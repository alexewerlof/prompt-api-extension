import { describeFsError } from '../../core/fs/errors'
import { parseArgs, parseCount } from '../../core/fs/shell/args'
import { noInput, noStdin, STDIN_NAME } from '../../core/fs/shell/input'
import { joinLines, splitLines } from '../../core/fs/shell/lines'
import { plural, streamed, usageError } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'grep [-i] [-n] [-C N] text [path ...]'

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
 * How many unreadable paths are named before the rest are only counted.
 *
 * A named failure costs a line and answers the question; a hundred would fill the clip with the
 * same sentence. Three is enough to show the shape of a failure and still leave room for hits.
 */
const NAMED_SKIPS = 3

/**
 * GNU's context options, which this `grep` does not take, matched in the spellings a model reaches
 * for by habit.
 *
 * Refused by name instead of as an unknown option: `-A 5` and `-C 5` are the same request, so the
 * answer can name the one this shell has and the model recovers in one step. A generic "invalid
 * option" costs it a second call to find out what was wrong.
 */
const CONTEXT_ALIAS = /^--?(?:[AB]\d*|(?:after|before)-context(?:=.*)?)$/

/**
 * The recursive flag, which a model writes by habit and which this `grep` always does anyway.
 *
 * A directory already recurses (see the summary), so `-r` asks for the search that would have
 * happened without it. Accepting it is worth more than naming it in a refusal: measured on a small
 * model, `grep -r` refused as an unknown option cost three of four steps, because "invalid option"
 * reads as "this shell cannot search a directory" and the next two calls go looking for another
 * way. `r` and `R` are therefore switches nothing reads, and the long spelling is dropped before
 * the parser sees it — a long option would otherwise be reported as `invalid option -- '-'`, which
 * names nothing at all.
 */
const RECURSIVE_LONG = /^--recursive(?:=.*)?$/

/** Drop the long spellings, so `parseArgs` never reports a `-` that stands for a real request. */
function withoutRecursiveFlags(args: string[]): string[] {
	return args.filter((arg) => !RECURSIVE_LONG.test(arg))
}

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
 *
 * `-C N` adds N lines around each hit, because a bare `path:12:text` line often answers nothing on
 * its own and the model's next call would be `head -n 12 | tail -n 1` to see what the sentence was.
 * Context lines are separated with GNU's `-`, so which line actually matched is still readable at a
 * glance; the `--` group dividers are left out, because on a 3-line window they are pure overhead.
 */
export const grep: CommandEntry = {
	usage: USAGE,
	summary: 'search for literal text; -C N adds context, a directory recurses',
	run: async (argv, ctx) => {
		const alias = argv.slice(1).find((arg) => CONTEXT_ALIAS.test(arg))
		if (alias) {
			return usageError('grep', `-A and -B are not supported; use -C N for N lines around a match`, USAGE)
		}

		const parsed = parseArgs(withoutRecursiveFlags(argv.slice(1)), { switches: 'inrR', values: ['C'] })
		if (!parsed.ok) return usageError('grep', parsed.error, USAGE)

		const [needle, ...paths] = parsed.args.operands
		if (needle === undefined) return usageError('grep', 'missing search text', USAGE)

		const contextValue = parsed.args.values.get('C') ?? '0'
		const context = parseCount(contextValue)
		if (context === undefined) {
			return usageError('grep', `invalid context length: '${contextValue}'`, USAGE)
		}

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
		/** The first few paths the walk could not read, named; `unreadable` counts every one. */
		const skipped: string[] = []
		const notes: string[] = []

		/**
		 * Record a path the walk could not read.
		 *
		 * A count alone was misleading in the way that matters: `grep: skipped 1 path it could not
		 * read` names neither the path nor the reason, and a model reading it concluded the command
		 * could not search at all. The first few failures are printed in the same
		 * `command: cannot open 'path': reason` shape `ls` uses, so the answer names what to fix.
		 */
		const skip = (display: string, error: unknown) => {
			unreadable += 1
			if (skipped.length < NAMED_SKIPS) skipped.push(describeFsError('grep', display, error))
		}

		/**
		 * Search one text. `display` is the path to prefix, or `undefined` for the pipe, where a
		 * prefix would name the whole tree the last command walked.
		 */
		const searchText = (display: string | undefined, text: string) => {
			chars += text.length
			const all = splitLines(text)

			// The cap counts matches, not printed lines, so it is applied while finding them and the
			// context is expanded afterwards — otherwise a wide window on one hit would look like
			// dozens of matches to the budget.
			const hits = new Set<number>()
			for (const [index, line] of all.entries()) {
				if (matches >= MAX_MATCHES) break
				const haystack = fold ? line.toLowerCase() : line
				if (!haystack.includes(needleKey)) continue
				matches += 1
				hits.add(index)
			}
			// Reported here rather than per file, so a search of a pipe says so too: a search that
			// quietly stopped is indistinguishable from one that found nothing.
			if (matches >= MAX_MATCHES && !notes.includes(matchCap)) notes.push(matchCap)
			if (hits.size === 0) return

			const shown = new Array<boolean>(all.length).fill(false)
			for (const index of hits) {
				const from = Math.max(0, index - context)
				const to = Math.min(all.length - 1, index + context)
				for (let cursor = from; cursor <= to; cursor += 1) shown[cursor] = true
			}

			for (const [index, line] of all.entries()) {
				if (!shown[index]) continue
				// GNU's two separators: `:` for the line that matched, `-` for the ones around it.
				const separator = hits.has(index) ? ':' : '-'
				if (display === undefined) {
					lines.push(numbered ? `${index + 1}${separator}${line}` : line)
				} else {
					lines.push(
						numbered
							? `${display}${separator}${index + 1}${separator}${line}`
							: `${display}${separator}${line}`,
					)
				}
			}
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
			} catch (error) {
				skip(display, error)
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
			} catch (error) {
				skip(display, error)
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
			} catch (error) {
				skip(display, error)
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
			// The display path is what the user typed, so a hit reads as `pages/example.com/pricing.md:12:...` and not
			// as an absolute path they have to map back to the call they made.
			await walk(root, root, 1)
		}

		// Named first, then counted: a tree with a hundred denials cannot fill the clip with the
		// same sentence, and the total is still stated so a partial search never looks complete.
		const rest = unreadable - skipped.length
		const tail = rest > 0 ? [...skipped, `grep: ${plural(rest, 'more path')} could not be read`] : skipped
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
