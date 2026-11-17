import { parseArgs } from '../shell/args'
import { output, plural, usageError } from '../shell/output'
import { splitLines } from '../shell/lines'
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

/**
 * `grep` — a literal substring search, recursive when given a directory.
 *
 * Not a pattern matcher. `a.b` looks for the four characters `a.b`, which is what "find this text"
 * means, and a regular expression is deliberately absent: a JS `RegExp` cannot be interrupted, so
 * one pathological pattern would freeze the panel with no way to abort it. Every match carries its
 * path (`-H` behaviour) and its line number with `-n`, because a hit the model cannot locate costs
 * it another call — and this shell has no pipes to count on.
 */
export const grep: CommandEntry = {
	usage: USAGE,
	summary: 'search files for literal text; a directory is searched recursively',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'in' })
		if (!parsed.ok) return usageError('grep', parsed.error, USAGE)

		const [needle, ...paths] = parsed.args.operands
		if (needle === undefined) return usageError('grep', 'missing search text', USAGE)

		const numbered = parsed.args.switches.has('n')
		const fold = parsed.args.switches.has('i')
		const needleKey = fold ? needle.toLowerCase() : needle
		const roots = paths.length > 0 ? paths : ['.']

		const lines: string[] = []
		/** Inodes already searched, which is what stops a symlink loop and a duplicate hit. */
		const visited = new Set<string>()
		let files = 0
		let chars = 0
		let matches = 0
		let unreadable = 0
		const notes: string[] = []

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
			chars += text.length

			const all = splitLines(text)
			for (const [index, line] of all.entries()) {
				if (matches >= MAX_MATCHES) break
				const haystack = fold ? line.toLowerCase() : line
				if (!haystack.includes(needleKey)) continue
				matches += 1
				lines.push(numbered ? `${display}:${index + 1}:${line}` : `${display}:${line}`)
			}
			if (matches >= MAX_MATCHES && notes.length === 0) {
				notes.push(`grep: stopped after ${MAX_MATCHES} matches; narrow the search`)
			}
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

		for (const root of roots) {
			// The display path is what the user typed, so a hit reads as `pages/p1:12:...` and not
			// as an absolute path they have to map back to the call they made.
			await walk(root, root, 1)
		}

		const tail = unreadable > 0 ? [`grep: skipped ${plural(unreadable, 'path')} it could not read`] : []
		const body = [...lines, ...notes, ...tail].join('\n')
		if (lines.length === 0) {
			return {
				text: [`grep: no matches for "${needle}" in ${roots.join(' ')}`, ...notes, ...tail].join('\n'),
				status: 1,
			}
		}
		return output(body)
	},
}
