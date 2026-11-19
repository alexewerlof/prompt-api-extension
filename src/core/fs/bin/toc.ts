import { parseHeadings, type MarkdownHeading } from '../../markdown/headings'
import { describeFsError } from '../errors'
import { parseFrontmatter } from '../frontmatter'
import { parseArgs } from '../shell/args'
import { splitLines } from '../shell/lines'
import { plural, streamed, usageError } from '../shell/output'
import type { CommandEntry } from '../shell/types'

const USAGE = 'toc [-s heading] file ...'

/**
 * Room kept back for the continuation line, so the clip never eats the one line that says how to
 * read the rest. Only spent when a section is actually too long.
 */
const CONTINUATION_RESERVE = 170

/** Headings a miss prints back, so a wrong heading costs one step instead of a second call. */
const MAX_HINT_HEADINGS = 20

/** One heading and the lines it owns: the heading line itself through the line before the next. */
interface Section {
	heading: MarkdownHeading
	/** 0-based index into the file's lines. */
	start: number
	/** 0-based index of the last line of the section, inclusive. */
	end: number
}

/**
 * `toc` — a markdown file's structure, and one section of it.
 *
 * The problem it solves is the one a captured page has always had: the text is far larger than the
 * context window, so the model needs a way to see *what is in* a document before it decides what to
 * read. The default answer is the table of contents — one line per heading, printed as the marker
 * the file itself contains (`## Teams`), because that states the level, states the exact text to
 * ask for, and is the string a model can search for. `-s` then returns that one section.
 *
 * `-s` is one heading, not a list: several reads are `toc -s A f; toc -s B f`, which is one tool
 * call because this shell chains pipelines with `;`. One flag that behaves one way beats a flag
 * that sometimes means a list.
 *
 * Oversized sections are clipped at a paragraph boundary and followed by the command that reads the
 * rest — never split into overlapping chunks. A tool result is replayed on every later turn, so an
 * overlap would be paid for on every request for the rest of the chat, and the reader here can ask
 * for the next slice instead.
 */
export const toc: CommandEntry = {
	usage: USAGE,
	summary: "list a file's headings and line numbers; -s reads one section",
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { values: ['s'] })
		if (!parsed.ok) return usageError('toc', parsed.error, USAGE)

		const { operands } = parsed.args
		const raw = parsed.args.values.get('s')

		// A heading pasted unquoted (`-s ## Pricing f`) hands `-s` only the marker. A bare run of
		// `#` is never a file name and never a heading, so joining the next word is unambiguous.
		let reference = raw
		if (reference !== undefined && /^#{1,6}$/.test(reference) && operands.length > 1) {
			const word = operands.shift()
			if (word !== undefined) reference = `${reference} ${word}`
		}

		if (operands.length === 0) {
			if (raw !== undefined) return usageError('toc', '-s needs a file to read it from', USAGE)
			if (ctx.stdin !== undefined) return { text: NO_FILE_FOR_PIPE, status: 1 }
			return usageError('toc', 'name a file', USAGE)
		}

		const notes: string[] = []
		const blocks: string[] = []
		let failed = false

		for (const path of operands) {
			if (path === '-') {
				// Line numbers are the point of this command, and a pipe has none of its own.
				notes.push(NO_FILE_FOR_PIPE)
				failed = true
				continue
			}

			let text: string
			try {
				text = await ctx.fs.read(path)
			} catch (error) {
				notes.push(describeFsError('toc', path, error))
				failed = true
				continue
			}

			const document = documentOf(text)
			if (reference === undefined) {
				blocks.push(renderOutline(path, document, ctx.maxChars))
				continue
			}

			const section = findSection(document, reference)
			if (!section) {
				blocks.push(renderMiss(path, document, reference))
				failed = true
				continue
			}
			blocks.push(renderSection(path, document, section, ctx.maxChars))
		}

		// Each block is clipped to its own share, so a two-file read does not let the first file
		// spend the whole budget and leave the second with a truncated heading list.
		const budget = blockBudget(blocks.length, ctx.maxChars)
		const clipped = reference === undefined ? blocks.map((block) => clipOutline(block, budget)) : blocks

		return streamed([...clipped, ...notes].filter((part) => part !== '').join('\n\n'), {
			// A pipe receives the blocks and never the diagnostics: a failed path is a note.
			stdout: blocks.join('\n\n'),
			notes,
			status: failed ? 1 : 0,
		})
	},
}

/** A pipe has no line numbers of its own, so `toc` cannot honour the one thing it prints. */
const NO_FILE_FOR_PIPE = 'toc: name a file; line numbers belong to a file, not to a pipe'

/** One file, parsed: its lines, its frontmatter and its headings. */
interface TocDocument {
	/** Every line of the file, without frontmatter stripping — the numbering `head`/`tail` uses. */
	lines: string[]
	frontmatter: Record<string, string>
	/** The headings, already moved onto the file's own line numbers. */
	sections: Section[]
}

function documentOf(text: string): TocDocument {
	// Headings are parsed on the body, never on the raw file: `truncated: false` followed by the
	// closing `---` is a setext heading to CommonMark, so every capture would report a section
	// nobody wrote. `bodyLine` puts the numbers back on the file.
	const parsed = parseFrontmatter(text)
	const headings = parseHeadings(parsed.body)
	const lines = splitLines(text)

	const sections = headings.map((heading, index) => {
		const start = heading.line + parsed.bodyLine
		const next = headings[index + 1]
		return { heading, start, end: (next ? next.line + parsed.bodyLine : lines.length) - 1 }
	})

	return { lines, frontmatter: parsed.data, sections }
}

/** `##`, for a heading the parser called level 2. */
function markerOf(heading: MarkdownHeading): string {
	return '#'.repeat(Math.max(1, Math.min(6, heading.level)))
}

/** The heading as the file writes it: `## Teams`. */
function headingLine(heading: MarkdownHeading): string {
	const text = heading.text.trim()
	return text ? `${markerOf(heading)} ${text}` : markerOf(heading)
}

/** The section as `-s` prints it: the heading line, then its body. */
function sectionText(document: TocDocument, section: Section): string {
	return [headingLine(section.heading), ...document.lines.slice(section.start + 1, section.end + 1)].join('\n')
}

/** `810 ch`, `3.1k ch`: characters, because the question is whether it fits one read. */
function describeChars(count: number): string {
	if (count < 1000) return `${count} ch`
	const thousands = (count / 1000).toFixed(1)
	return `${thousands}k ch`
}

/**
 * The table of contents.
 *
 * The marker rather than an id: `## Teams` is what the file says, so it is what the model asks for,
 * and it carries the level and the extent (the section ends at the next line starting with `#`).
 */
function renderOutline(path: string, document: TocDocument, maxChars: number): string {
	const title = document.frontmatter.title?.trim() || document.sections[0]?.heading.text.trim()
	const summary = [plural(document.lines.length, 'line'), plural(document.sections.length, 'section')]
	const head = title ? `${path} — ${title} · ${summary.join(' · ')}` : `${path} · ${summary.join(' · ')}`

	if (document.sections.length === 0) {
		return `${head}\n(no headings — read it with cat or head)`
	}

	const lines = [head]
	let used = head.length
	for (const section of document.sections) {
		const locator =
			section.end > section.start ? `L${section.start + 1}-${section.end + 1}` : `L${section.start + 1}`
		const line = `${headingLine(section.heading)} — ${locator} · ${describeChars(sectionText(document, section).length)}`
		if (used + line.length + 1 > maxChars) {
			const left = document.sections.length - lines.length + 1
			lines.push(`… (clipped at ${plural(left, 'heading')}; use toc -s "<heading>" or grep -n)`)
			break
		}
		lines.push(line)
		used += line.length + 1
	}

	return lines.join('\n')
}

/** An outline block is already clipped by `renderOutline`; this keeps a wide budget honest. */
function clipOutline(block: string, budget: number): string {
	if (block.length <= budget) return block
	const lines = block.split('\n')
	const kept: string[] = []
	let used = 0
	for (const line of lines) {
		if (used + line.length + 1 > budget - CONTINUATION_RESERVE) break
		kept.push(line)
		used += line.length + 1
	}
	kept.push('… (clipped; use toc -s "<heading>" or grep -n)')
	return kept.join('\n')
}

/** A heading value as `-s` received it, split into the text to match and the level it named. */
function parseReference(raw: string): { text: string; level?: number } {
	let value = raw.trim()
	const marker = /^(#{1,6})\s*/.exec(value)
	const level = marker?.[1]?.length
	if (marker) value = value.slice(marker[0].length)
	// A model may paste an outline line whole, so the locator and the size it carries are dropped
	// before matching — the text it copied is what has to hit.
	value = value.replace(/\s+[—–-]\s+L\d+(?:-\d+)?(?:\s+·\s+[\d.]+k?\s*ch)?$/, '')
	value = value.replace(/\s+·\s+[\d.]+k?\s*ch$/, '')
	return { text: value.trim(), level }
}

/**
 * The section a reference names.
 *
 * Three attempts, in the order a reader would try them: the text exactly, the text somewhere in a
 * heading, then the text somewhere in a body. When the reference carried `#`s the level is part of
 * the question, which is the only way to name the right one of two sections that share a title.
 */
function findSection(document: TocDocument, reference: string): Section | undefined {
	const { text, level } = parseReference(reference)
	if (text === '') return undefined
	const needle = text.toLowerCase()

	const candidates =
		level === undefined ? document.sections : document.sections.filter((section) => section.heading.level === level)
	const byHeading = candidates.filter((section) => section.heading.text !== '')
	return (
		byHeading.find((section) => section.heading.text.toLowerCase() === needle) ??
		byHeading.find((section) => section.heading.text.toLowerCase().includes(needle)) ??
		candidates.find((section) => sectionText(document, section).toLowerCase().includes(needle))
	)
}

/** What a miss says: the headings that do exist, so the next call is a correction and not a guess. */
function renderMiss(path: string, document: TocDocument, reference: string): string {
	const { text } = parseReference(reference)
	if (document.sections.length === 0) {
		return `${path}: no section matching "${text}" — the file has no headings (read it with cat or head)`
	}
	const names = document.sections.slice(0, MAX_HINT_HEADINGS).map((section) => headingLine(section.heading))
	const more =
		document.sections.length > MAX_HINT_HEADINGS ? ` (+${document.sections.length - MAX_HINT_HEADINGS} more)` : ''
	return `${path}: no section matching "${text}" — headings: ${names.join(' | ')}${more}`
}

/**
 * One section, clipped at a paragraph boundary when it will not fit.
 *
 * The footer is computed from what was actually returned, so the next call needs no arithmetic —
 * and it is the reason this command can be small while a 300-line section still works.
 */
function renderSection(path: string, document: TocDocument, section: Section, maxChars: number): string {
	const full = sectionText(document, section)
	if (full.length <= maxChars) return full

	const header = headingLine(section.heading)
	const body = document.lines.slice(section.start + 1, section.end + 1)
	const limit = Math.max(0, maxChars - CONTINUATION_RESERVE)
	const kept: string[] = []
	let used = header.length + 1

	for (const line of body) {
		if (used + line.length + 1 > limit) break
		kept.push(line)
		used += line.length + 1
	}

	if (kept.length === 0) {
		// One line longer than the whole budget: a partial line is still better than an empty
		// answer, and there is no line boundary to continue from.
		const first = body[0] ?? ''
		return `${header}\n${first.slice(0, Math.max(0, limit - header.length - 1))}… (line clipped; read it with head -n ${section.start + 2} ${path})`
	}

	// Back up to the last blank line, so a paragraph is not cut through — but only if that keeps
	// most of what fitted, because a document with no blank lines would otherwise lose everything.
	let cut = kept.length
	while (cut > 0 && kept[cut - 1]?.trim() !== '') cut -= 1
	if (cut >= Math.ceil(kept.length / 2)) kept.length = cut

	const lastLine = section.start + kept.length + 1
	const endLine = section.end + 1
	const startLine = section.start + 1
	const remaining = endLine - lastLine
	const continuation = `head -n ${endLine} ${path} | tail -n ${remaining}`

	return [
		header,
		...kept,
		`${path} lines ${startLine}-${lastLine} of ${startLine}-${endLine} — continue with: ${continuation}`,
	].join('\n')
}

/** Each block's share of the result, so one file cannot spend the budget of every file. */
function blockBudget(count: number, maxChars: number): number {
	if (count <= 1) return maxChars
	return Math.max(400, Math.floor(maxChars / count) - 2)
}
