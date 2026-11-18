import { describeFsError } from '../errors'
import { DEFAULT_SEARCH_DEPTH, MAX_SEARCH_MATCHES, MAX_SEARCH_PATHS, matchName, searchTree } from '../search'
import { parseArgs, parseCount } from '../shell/args'
import { failure, output, plural, usageError } from '../shell/output'
import type { CommandEntry, ShellContext } from '../shell/types'
import type { DentType } from '../types'

const USAGE = 'find [path ...] [-name pattern] [-maxdepth N] [-type f|d]'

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
 * finds `./pages/p1.md` without the pattern having to know the directory. The walk itself lives
 * in `../search.ts`, which the file explorer's search box shares: one recursion, so a command and
 * a page cannot answer differently about what is under a directory.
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
		let maxDepth = DEFAULT_SEARCH_DEPTH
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
	const result = await searchTree(ctx.fs, {
		roots,
		maxDepth: filters.maxDepth,
		matches: (stat) => {
			if (filters.type !== undefined && stat.type !== filters.type) return false
			return filters.pattern === undefined || matchName(filters.pattern, stat.name)
		},
	})

	// A root that could not be reached is printed where its operand was, so the order of the
	// answer is the order of the call rather than the order of the failures.
	const lines = result.entries.map((entry): string =>
		entry.kind === 'match' ? entry.match.display : describeFsError('find', entry.error.display, entry.error.error),
	)
	const failed = result.entries.some((entry) => entry.kind === 'error')

	const notes: string[] = []
	if (result.truncatedMatches) {
		notes.push(`find: stopped after ${MAX_SEARCH_MATCHES} matches; narrow the search`)
	}
	if (result.truncatedPaths) {
		notes.push(`find: stopped after ${plural(MAX_SEARCH_PATHS, 'path')}; search a narrower directory`)
	}
	const tail = result.unreadable > 0 ? [`find: skipped ${plural(result.unreadable, 'path')} it could not read`] : []

	if (lines.length === 0) {
		const what = filters.pattern === undefined ? 'no paths' : `no matches for "${filters.pattern}"`
		return failure([`find: ${what} in ${roots.join(' ')}`, ...notes, ...tail].join('\n'))
	}

	const text = [...lines, ...notes, ...tail].join('\n')
	return failed ? failure(text) : output(text)
}
