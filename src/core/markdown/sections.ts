import { parseHeadings, type MarkdownHeading } from './headings'
import type { OutlineEntry, PageChunk } from '../types'
import { createId } from '../util'

/**
 * A markdown document split at its headings.
 *
 * Two very different things need this: the capture pipeline, which turns a page into chunks a
 * page snapshot stores, and a pasted text, which becomes a page-shaped attachment and needs the
 * same outline so its block can list what it contains. One walk, so `toc`, the block and the
 * extractor cannot disagree about where a section starts.
 *
 * It lives in `core` rather than next to the extractor because `core` must not import `browser`,
 * and a second implementation would be the disagreement this avoids.
 */

/** Sections larger than this are split at paragraph boundaries. */
const MAX_CHUNK_CHARS = 2400
/** Sections smaller than this are merged into the previous one. */
const MIN_CHUNK_CHARS = 200

export interface SectionSplit {
	outline: OutlineEntry[]
	chunks: PageChunk[]
}

/** One heading and the lines it owns: the heading line through the line before the next one. */
export interface SectionExtent {
	heading: MarkdownHeading
	/** 0-based index of the heading line. */
	start: number
	/** 0-based index of the section's last line, inclusive. */
	end: number
}

/**
 * The line span each heading owns, so a reader and a size check cannot disagree about where a
 * section ends.
 *
 * `offset` moves the result from the parsed text onto the file: a caller that parsed a body
 * without its frontmatter passes the frontmatter's `bodyLine`, and one that parsed the whole
 * file passes nothing. The arithmetic that puts a heading back on the file's own numbering
 * lives here rather than in each caller, which is what keeps `toc` and the skill budget
 * honest about the same document.
 *
 * `lineCount` is the length of the **file**, so the last section ends on the file's last line
 * whatever the offset: adding the offset there too would count the frontmatter twice.
 */
export function sectionExtents(headings: readonly MarkdownHeading[], lineCount: number, offset = 0): SectionExtent[] {
	return headings.map((heading, index) => {
		const next = headings[index + 1]
		return {
			heading,
			start: heading.line + offset,
			end: (next ? next.line + offset : lineCount) - 1,
		}
	})
}

function splitLongText(text: string): string[] {
	if (text.length <= MAX_CHUNK_CHARS) return [text]
	const paragraphs = text.split(/\n{2,}/)
	const parts: string[] = []
	let current = ''
	for (const paragraph of paragraphs) {
		if (current.length + paragraph.length + 2 > MAX_CHUNK_CHARS && current) {
			parts.push(current)
			current = paragraph
		} else {
			current = current ? `${current}\n\n${paragraph}` : paragraph
		}
	}
	if (current) parts.push(current)
	return parts
}

/**
 * Split markdown at heading boundaries.
 *
 * Every heading starts a new chunk, which lines up with how people talk about a page
 * ("what does the Pricing section say?"). Oversized sections are split further so a
 * single chunk stays useful as a retrieval unit.
 */
export function splitIntoSections(markdown: string): SectionSplit {
	const lines = markdown.split('\n')
	// One heading parser for the whole repo, shared with the `toc` command, so the outline the
	// model is shown and the sections it can ask for cannot disagree about what a heading is.
	const headings = parseHeadings(markdown)

	const outline: OutlineEntry[] = headings.map((heading, index) => ({
		id: `h${index}`,
		level: heading.level,
		text: heading.text || `Section ${index + 1}`,
		line: heading.line,
	}))

	const chunks: PageChunk[] = []
	const pushChunk = (heading: string, body: string, line: number) => {
		const text = body.trim()
		if (!text) return
		for (const part of splitLongText(text)) {
			chunks.push({
				id: createId('chunk'),
				heading,
				text: part,
				line,
			})
		}
	}

	if (headings.length === 0) {
		pushChunk('', markdown, 0)
		return { outline, chunks }
	}

	const introEnd = headings[0]?.line ?? 0
	const intro = lines.slice(0, introEnd).join('\n').trim()
	if (intro) pushChunk('Introduction', intro, 0)

	headings.forEach((heading, index) => {
		const start = heading.line
		const end = headings[index + 1]?.line ?? lines.length
		const body = lines.slice(start, end).join('\n')
		// Drop the heading line itself; the chunk carries it as a label.
		const withoutHeading = body.split('\n').slice(1).join('\n')
		pushChunk(heading.text, withoutHeading, start)
	})

	// Merge tiny neighbours so we do not embed heading-only fragments.
	const merged: PageChunk[] = []
	for (const chunk of chunks) {
		const previous = merged[merged.length - 1]
		if (previous && previous.text.length < MIN_CHUNK_CHARS && previous.heading === chunk.heading) {
			previous.text = `${previous.text}\n\n${chunk.text}`
			continue
		}
		merged.push({ ...chunk })
	}

	return { outline, chunks: merged }
}
