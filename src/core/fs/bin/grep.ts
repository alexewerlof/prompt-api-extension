import { parseArgs } from '../shell/args'
import { noInput, noStdin, STDIN_NAME } from '../shell/input'
import { joinLines, splitLines } from '../shell/lines'
import { plural, streamed, usageError } from '../shell/output'
import type { CommandEntry } from '../shell/types'

const USAGE = 'grep [-i] [-n] text [path ...]'

/**
 * The search budget.
 *
 * Recursion is the only thing here that can multiply work, so it is bounded three ways: files,
 * depth and characters read. The bounds are reported when they bite, because a search that
 * quietly stopped is indistinguishable from a search that found nothing.
 */
const MAX_FILES = 200
const MAX_DEPTH = 8
const MAX_CHARS = 2_000_000
const MAX_MATCHES = 200

/** Said once, so both a walk and a pipe report the same bound in the same words. */
const matchCap = `grep: stopped after ${MAX_MATCHES} matches; narrow the search`

/**
 * `grep` — a literal substring search over files, directories and the pipe above it.
 *
 * Not a pattern matcher. `a.b` looks for the four characters `a.b`, which is what "find this text"
 * means, and a regular expression is deliberately absent: a JS `RegExp` cannot be interrupted, so
 * one pathological pattern would freeze the panel with no way to abort it. Every file match
 * carries its path (`-H` behaviour) and its line number with `-n`, because a hit the model cannot
 * locate costs it another call.
 *
 * On a pipe it prints the lines alone: the path is the whole tree when the paths were a `find`, so
 * a prefix would be noise, and `find . -name '*.md' | grep pricing` is the call this exists for.
 * A search that matched nothing reports that in one sentence and hands the pipe nothing, so
 * `grep zzz x | wc -l` counts zero lines rather than one.
 */
export const grep: CommandEntry = {
	usage: USAGE,
	summary: 'search for literal text; a directory is searched recursively',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'in' })
		if (!parsed.ok) return usageError('grep', parsed.error, USAGE)

		const [needle, ...paths] = parsed.args.operands
		if (needle === undefined) return usageError('grep', 'missing search text', USAGE)

		const numbered = parsed.args.switches.has('n')
		const fold = parsed.args.switches.has('i')
		const needleKey = fold ? needle.toLowerCase() : needle
		const roots = paths
		/** What a `|` handed this command, which is what a call with no path reads. */
		const piped = ctx.stdin

		/** A pipeline that names neither a path nor `-` reads the pipe; with neither there is nothing. */
		if (roots.length === 0 && piped === undefined) return { text: noInput('grep'), status: 1 }

		const lines: string[] = []
		/** Inodes already searched, which is what stops a symlink loop and a duplicate hit. */
		const visited = new Set<string>()
		let files = 0
		let chars = 0
		let matches = 0
		let unreadable = 0
		const notes: string[] = []

		/**
		 * Search one text. `display` is the path to prefix, or `undefined` for the pipe, where a
		 * prefix would name the whole tree the last command walked.
		 */
		const searchText = (display: string | undefined, text: string) => {
			chars += text.length
			const all = splitLines(text)
			for (const [index, line] of all.entries()) {
				if (matches >= MAX_MATCHES) break
				const haystack = fold ? line.toLowerCase() : line
				if (!haystack.includes(needleKey)) continue
				matches += 1
				if (display === undefined) lines.push(numbered ? `${index + 1}:${line}` : line)
				else lines.push(numbered ? `${display}:${index + 1}:${line}` : `${display}:${line}`)
			}
			// Reported here rather than per file, so a search of a pipe says so too: a search that
			// quietly stopped is indistinguishable from one that found nothing.
			if (matches >= MAX_MATCHES && !notes.includes(matchCap)) notes.push(matchCap)
		}

		const searchPipe = (text: string) => {
			if (chars >= MAX_CHARS) {
				notes.push(`grep: stopped after ${plural(MAX_CHARS, 'character')} searched`)
				return
			}
			searchText(undefined, text)
		}

		const searchFile = async (display: string, path: string) => {
			if (files >= MAX_FILES) {
				if (!notes.includes(`grep: stopped after ${MAX_FILES} files; search a narrower directory`)) {
					notes.push(`grep: stopped after ${MAX_FILES} files; search a narrower directory`)
				}
				return
			}
			if (chars >= MAX_CHARS) {
				if (!notes.includes(`grep: stopped after ${plural(MAX_CHARS, 'character')} searched`)) {
					notes.push(`grep: stopped after ${plural(MAX_CHARS, 'character')} searched`)
				}
				return
			}

			let text: string
			try {
				text = await ctx.fs.read(path)
			} catch {
				unreadable += 1
				return
			}
			files += 1
			searchText(display, text)
		}

		const walk = async (path: string, display: string, depth: number) => {
			if (depth > MAX_DEPTH) {
				notes.push(`grep: stopped ${plural(depth, 'level')} deep; search a narrower directory`)
				return
			}

			let stat
			try {
				stat = await ctx.fs.stat(path)
			} catch {
				unreadable += 1
				return
			}
			// One search per inode: a symlink to a file already read is the same file, and a
			// symlinked directory is how a recursive walk would never come back.
			if (visited.has(stat.inode)) return
			visited.add(stat.inode)

			if (stat.type !== 'dir') {
				await searchFile(display, path)
				return
			}

			let entries
			try {
				entries = await ctx.fs.list(path)
			} catch {
				unreadable += 1
				return
			}
			for (const entry of entries) {
				if (entry.name.startsWith('.')) continue
				await walk(entry.path, `${display}/${entry.name}`, depth + 1)
			}
		}

		if (roots.length === 0 && piped !== undefined) {
			searchPipe(piped)
		}

		for (const root of roots) {
			if (root === STDIN_NAME) {
				if (piped === undefined) return { text: noStdin('grep'), status: 1 }
				searchPipe(piped)
				continue
			}
			// The display path is what the user typed, so a hit reads as `pages/p1:12:...` and not
			// as an absolute path they have to map back to the call they made.
			await walk(root, root, 1)
		}

		const tail = unreadable > 0 ? [`grep: skipped ${plural(unreadable, 'path')} it could not read`] : []
		const diagnostics = [...notes, ...tail]
		const where = roots.length > 0 ? roots.join(' ') : STDIN_NAME

		if (lines.length === 0) {
			const message = `grep: no matches for "${needle}" in ${where}`
			return {
				text: [message, ...diagnostics].join('\n'),
				stdout: '',
				notes: [message, ...diagnostics],
				status: 1,
			}
		}

		return streamed([...lines, ...diagnostics].join('\n'), {
			stdout: joinLines(lines),
			notes: diagnostics,
			status: 0,
		})
	},
}
