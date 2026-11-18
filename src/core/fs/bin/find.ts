import { describeFsError } from '../errors'
import { parseArgs, parseCount } from '../shell/args'
import { failure, output, plural, usageError } from '../shell/output'
import type { CommandEntry, ShellContext } from '../shell/types'
import type { DentType, FsStat } from '../types'

const USAGE = 'find [path ...] [-name pattern] [-maxdepth N] [-type f|d]'

/**
 * What one call may print, and what it may visit to find it.
 *
 * Recursion is the only thing here that multiplies work, so it is bounded the way `grep` is: a
 * search that quietly stopped is indistinguishable from a search that found nothing, so the
 * bounds are reported when they bite.
 */
const MAX_MATCHES = 200
const MAX_PATHS = 2000

/** The depth walked when `-maxdepth` is not given. A path is capped at 32 segments anyway. */
const DEFAULT_MAXDEPTH = 8

/**
 * Whether `name` matches `pattern`, where `*` is any run of characters and `?` is exactly one.
 *
 * Two pointers and a remembered star, so the whole match is linear in the name: a pattern from
 * the model cannot blow up the way a backtracking matcher would (`a*a*a*…` against a long file
 * name), and there is no `RegExp` to interrupt. This is the only wildcard support in the shell,
 * and it is deliberately no more than the two forms a model already writes.
 */
export function matchName(pattern: string, name: string): boolean {
	let p = 0
	let n = 0
	/** The position of the last `*`, and how much of the name it has swallowed so far. */
	let star = -1
	let resume = 0

	while (n < name.length) {
		const expected = pattern[p]
		if (expected === '*') {
			star = p
			resume = n
			p += 1
			continue
		}
		if (expected === '?' || expected === name[n]) {
			p += 1
			n += 1
			continue
		}
		// No match here: give the last `*` one more character before giving up.
		if (star >= 0) {
			resume += 1
			n = resume
			p = star + 1
			continue
		}
		return false
	}

	// A trailing run of stars matches the empty string.
	while (pattern[p] === '*') p += 1
	return p === pattern.length
}

/**
 * Join a directory as the caller typed it to a child's name.
 *
 * The display path is what the model wrote, not an absolute path: `find . -name '*.md'` answers
 * `./transcript.md`, which is the path it can hand straight back to `cat`. Only the separator is
 * special, because `/` already ends with one and `./a` must not become `//a` or `.//a`.
 */
function joinDisplay(base: string, name: string): string {
	return base.endsWith('/') ? `${base}${name}` : `${base}/${name}`
}

interface Filters {
	pattern?: string
	maxDepth: number
	type?: Extract<DentType, 'file' | 'dir'>
}

/**
 * `find` — paths by name, which is the question `ls` cannot answer from the outside.
 *
 * Only three of GNU's predicates are here on purpose: `-name` with `*` and `?` (the form a model
 * writes without being taught), `-maxdepth` (how far down to look), and `-type f|d` (files or
 * directories). `-o`, `-size`, `-mtime`, `-path` and `-exec` are absent: each is another branch in
 * the parser and another line in the request, and none answers a question this tree raises.
 *
 * Matching is case-sensitive and applies to the **basename**, as GNU's does, so `-name '*.md'`
 * finds `./pages/p1.md` without the pattern having to know the directory.
 */
export const find: CommandEntry = {
	usage: USAGE,
	summary: 'search the tree by name; -name takes * and ?, -maxdepth bounds the depth',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { values: ['name', 'maxdepth', 'type'] })
		if (!parsed.ok) return usageError('find', parsed.error, USAGE)

		const { values, operands } = parsed.args
		const typeValue = values.get('type')
		if (typeValue !== undefined && typeValue !== 'f' && typeValue !== 'd') {
			return usageError('find', `invalid -type '${typeValue}' (use f for files, d for directories)`, USAGE)
		}

		const depthValue = values.get('maxdepth')
		let maxDepth = DEFAULT_MAXDEPTH
		if (depthValue !== undefined) {
			const depth = parseCount(depthValue)
			if (depth === undefined) {
				return usageError('find', `invalid -maxdepth '${depthValue}' (a whole number of levels)`, USAGE)
			}
			maxDepth = depth
		}

		const filters: Filters = {
			pattern: values.get('name'),
			maxDepth,
			type: typeValue === 'f' ? 'file' : typeValue === 'd' ? 'dir' : undefined,
		}

		const roots = operands.length > 0 ? operands : ['.']
		return walkTree(ctx, filters, roots)
	},
}

async function walkTree(ctx: ShellContext, filters: Filters, roots: string[]) {
	const lines: string[] = []
	const notes: string[] = []
	/** Inodes already listed, which is what stops a hard link from being walked twice. */
	const seen = new Set<string>()
	let visited = 0
	let matches = 0
	let unreadable = 0
	let failed = false

	const matchesFilters = (stat: FsStat): boolean => {
		if (filters.type !== undefined && stat.type !== filters.type) return false
		return filters.pattern === undefined || matchName(filters.pattern, stat.name)
	}

	const walk = async (path: string, display: string, depth: number): Promise<void> => {
		if (matches >= MAX_MATCHES || visited >= MAX_PATHS) return
		visited += 1

		let stat: FsStat
		try {
			stat = await ctx.fs.stat(path)
		} catch (error) {
			// A root the caller named is a failure; a directory inside the walk is something to
			// count and move past, because one unreadable branch must not end the search.
			if (depth === 0) {
				lines.push(describeFsError('find', display, error))
				failed = true
			} else {
				unreadable += 1
			}
			return
		}

		// The starting point is a result like any other, which is what makes `-maxdepth 0`
		// print exactly the path that was asked about.
		if (matches < MAX_MATCHES && matchesFilters(stat)) {
			lines.push(display)
			matches += 1
		}

		if (stat.type !== 'dir' || depth >= filters.maxDepth) return
		if (seen.has(stat.inode)) return
		seen.add(stat.inode)

		let entries: FsStat[]
		try {
			entries = await ctx.fs.list(path)
		} catch {
			unreadable += 1
			return
		}

		for (const entry of entries) {
			if (matches >= MAX_MATCHES || visited >= MAX_PATHS) return
			// The walk never follows a directory symlink: it is a name, and following it is how a
			// recursive walk meets an ancestor and never comes back.
			await walk(entry.path, joinDisplay(display, entry.name), depth + 1)
		}
	}

	for (const root of roots) {
		await walk(root, root, 0)
	}

	if (matches >= MAX_MATCHES) notes.push(`find: stopped after ${MAX_MATCHES} matches; narrow the search`)
	if (visited >= MAX_PATHS) {
		notes.push(`find: stopped after ${plural(MAX_PATHS, 'path')}; search a narrower directory`)
	}
	const tail = unreadable > 0 ? [`find: skipped ${plural(unreadable, 'path')} it could not read`] : []

	if (lines.length === 0) {
		const what = filters.pattern === undefined ? 'no paths' : `no matches for "${filters.pattern}"`
		return failure([`find: ${what} in ${roots.join(' ')}`, ...notes, ...tail].join('\n'))
	}

	const text = [...lines, ...notes, ...tail].join('\n')
	return failed ? failure(text) : output(text)
}
