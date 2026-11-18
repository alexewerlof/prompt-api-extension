import type { ShellFs } from './shell/types'
import type { FsStat } from './types'

/**
 * One walk over the tree, shared by `find` and the file explorer's search.
 *
 * A command and a page ask the same question — "what under here is called that" — and the
 * answer has to be the same one, so the recursion, the bounds and the name matcher live here
 * rather than in the shell. This module imports nothing from `src/state` and nothing from
 * `bin/`: it takes the two calls it needs as a port, which is what lets it be tested against an
 * in-memory tree in milliseconds and reused by a surface with the stored one.
 */

/**
 * What one walk may report, and what it may visit to find it.
 *
 * Recursion is the only thing here that multiplies work, so it is bounded the way `grep` is: a
 * search that quietly stopped is indistinguishable from a search that found nothing, so the
 * bounds are reported when they bite. A caller that hits one is told which, and says so.
 */
export const MAX_SEARCH_MATCHES = 200
export const MAX_SEARCH_PATHS = 2000

/** The depth walked when the caller does not say. A path is capped at 32 segments anyway. */
export const DEFAULT_SEARCH_DEPTH = 8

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
 * Whether a typed query matches a name, the way a file browser's search box does.
 *
 * A query with `*` or `?` in it is a pattern, so `*.md` and `q?.json` mean what they do in
 * `find`; a query without one is a substring, so typing `report` finds `q4-report.md`. Both
 * sides are lowercased first, because a name-search that is case-sensitive on a case-insensitive
 * filesystem would hide the file the user can see.
 */
export function matchesNameQuery(name: string, query: string): boolean {
	const needle = query.trim()
	if (needle === '') return false
	const pattern = needle.includes('*') || needle.includes('?') ? needle : `*${needle}*`
	return matchName(pattern.toLowerCase(), name.toLowerCase())
}

/** One path the walk reported, with the path it was reached by. */
export interface SearchMatch {
	/** The absolute path, as the filesystem resolved it. */
	path: string
	/** The path as the caller named it: `find` prints this, and it is what it typed. */
	display: string
	stat: FsStat
	/** How many levels below its root this path is; a root is 0. */
	depth: number
}

/** A root the caller named that could not be reached at all. */
export interface SearchRootError {
	/** The root as the caller named it. */
	root: string
	display: string
	error: unknown
}

/**
 * One thing the walk met, in the order it met it.
 *
 * Matches and root failures share a list because their order is the answer: `find nope a.md`
 * prints the failure where the operand was, and a surface that gathered errors at the end would
 * be re-reading the order out of the paths.
 */
export type SearchEntry = { kind: 'match'; match: SearchMatch } | { kind: 'error'; error: SearchRootError }

export interface SearchOptions {
	roots: string[]
	/** Whether a visited path is a result. Without one, every visited path is. */
	matches?: (stat: FsStat, depth: number) => boolean
	/** Whether a root itself may match. The explorer searches *inside* the open directory. */
	includeRoot?: boolean
	maxDepth?: number
	maxMatches?: number
	maxPaths?: number
	/** How a root is spelled in `display`. Defaults to the root as the caller gave it. */
	displayRoot?: (root: string) => string
}

export interface SearchOutcome {
	entries: SearchEntry[]
	/** Directories inside the walk that could not be listed. */
	unreadable: number
	truncatedMatches: boolean
	truncatedPaths: boolean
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

/**
 * Walk depth-first, in the order the filesystem lists, and report what matched.
 *
 * Only `stat` and `list` are used, so the walker cannot widen its own reach: the port decides
 * what may be read. A root the caller named is a failure when it cannot be reached; a directory
 * found inside the walk is counted and stepped past, because one unreadable branch must not end
 * the search. A directory symlink is never followed — it is a name, and following it is how a
 * recursive walk meets an ancestor and never comes back.
 */
export async function searchTree(fs: Pick<ShellFs, 'stat' | 'list'>, options: SearchOptions): Promise<SearchOutcome> {
	const maxDepth = options.maxDepth ?? DEFAULT_SEARCH_DEPTH
	const maxMatches = options.maxMatches ?? MAX_SEARCH_MATCHES
	const maxPaths = options.maxPaths ?? MAX_SEARCH_PATHS
	const includeRoot = options.includeRoot ?? true
	const accepts = options.matches ?? (() => true)
	const displayRoot = options.displayRoot ?? ((root: string) => root)

	const entries: SearchEntry[] = []
	/** Inodes already walked, which is what stops a hard link from being walked twice. */
	const seen = new Set<string>()
	let visited = 0
	let matchCount = 0
	let unreadable = 0
	let truncatedMatches = false
	let truncatedPaths = false

	const walk = async (path: string, display: string, depth: number, known?: FsStat): Promise<void> => {
		if (matchCount >= maxMatches) {
			truncatedMatches = true
			return
		}
		if (visited >= maxPaths) {
			truncatedPaths = true
			return
		}
		visited += 1

		let stat = known
		if (!stat) {
			try {
				stat = await fs.stat(path)
			} catch (error) {
				if (depth === 0) entries.push({ kind: 'error', error: { root: path, display, error } })
				else unreadable += 1
				return
			}
		}

		// The starting point is a result like any other, which is what makes `find -maxdepth 0`
		// print exactly the path that was asked about. The explorer turns it off: the directory
		// it searched is the scope, not a hit.
		if ((includeRoot || depth > 0) && accepts(stat, depth)) {
			entries.push({ kind: 'match', match: { path: stat.path, display, stat, depth } })
			matchCount += 1
		}

		if (stat.type !== 'dir' || depth >= maxDepth) return
		if (seen.has(stat.inode)) return
		seen.add(stat.inode)

		let children: FsStat[]
		try {
			children = await fs.list(path)
		} catch {
			unreadable += 1
			return
		}

		for (const child of children) {
			await walk(child.path, joinDisplay(display, child.name), depth + 1, child)
			if (truncatedMatches || truncatedPaths) return
		}
	}

	for (const root of options.roots) await walk(root, displayRoot(root), 0)

	return { entries, unreadable, truncatedMatches, truncatedPaths }
}
