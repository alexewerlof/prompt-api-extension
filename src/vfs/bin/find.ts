import { describeFsError } from '../../core/fs/errors'
import { DEFAULT_SEARCH_DEPTH, MAX_SEARCH_MATCHES, MAX_SEARCH_PATHS, matchName, searchTree } from '../../core/fs/search'
import { parseArgs, parseCount } from '../../core/fs/shell/args'
import { joinLines } from '../../core/fs/shell/lines'
import { plural, streamed, usageError } from '../../core/fs/shell/output'
import type { CommandEntry, ShellContext } from '../../core/fs/shell/types'
import type { DentType } from '../../core/fs/types'

const USAGE = 'find [path ...] [-name pattern] [-maxdepth N] [-type f|d]'

/**
 * The action predicates, matched in the spellings a model reaches for by habit.
 *
 * Refused by name for the same reason `grep` refuses `-A`: the option parser reports the first
 * letter of the cluster, so `-exec` arrives as `invalid option -- 'e'`, which names the letter
 * rather than the request and gives a model nothing to do next. Measured on a small model, that
 * refusal produced two more calls (`-exec … +`, then `-exec … \;`) before it gave up entirely.
 * The sentence names the pipe, which is the shape that does this job in this shell.
 */
const EXEC_PREDICATE = /^-exec(?:dir)?$|^-ok(?:dir)?$/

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
	summary: 'search the tree by name; -name takes * and ?',
	run: async (argv, ctx) => {
		const exec = argv.slice(1).find((arg) => EXEC_PREDICATE.test(arg))
		if (exec) {
			return usageError(
				'find',
				`${exec} cannot run commands here; pipe into grep instead: find . -name '*.md' | grep -n text`,
				USAGE,
			)
		}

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
	const matches = result.entries.flatMap((entry) => (entry.kind === 'match' ? [entry.match.display] : []))
	const failures = result.entries.flatMap((entry) =>
		entry.kind === 'error' ? [describeFsError('find', entry.error.display, entry.error.error)] : [],
	)

	const bounds: string[] = []
	if (result.truncatedMatches) {
		bounds.push(`find: stopped after ${MAX_SEARCH_MATCHES} matches; narrow the search`)
	}
	if (result.truncatedPaths) {
		bounds.push(`find: stopped after ${plural(MAX_SEARCH_PATHS, 'path')}; search a narrower directory`)
	}
	const tail = result.unreadable > 0 ? [`find: skipped ${plural(result.unreadable, 'path')} it could not read`] : []

	if (lines.length === 0) {
		const what = filters.pattern === undefined ? 'no paths' : `no matches for "${filters.pattern}"`
		const message = `find: ${what} in ${roots.join(' ')}`
		return {
			text: [message, ...bounds, ...tail].join('\n'),
			stdout: '',
			notes: [message, ...bounds, ...tail],
			status: 1,
		}
	}

	// Only the paths are data: `find` piped into anything is a list of paths, and an unreachable
	// root is a note beside it rather than a line the next command would count as a file. A
	// directory the walk could not list deep down does not fail the command, as before.
	const text = [...lines, ...bounds, ...tail].join('\n')
	return streamed(text, {
		stdout: joinLines(matches),
		notes: [...failures, ...bounds, ...tail],
		status: failures.length > 0 ? 1 : 0,
	})
}
