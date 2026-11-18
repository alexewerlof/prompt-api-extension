import { fsMessage } from '../../core/fs/errors'
import { USER_ACCESS } from '../../core/fs/mode'
import { ROOT } from '../../core/fs/path'
import { matchesNameQuery, searchTree, type SearchEntry, type SearchMatch } from '../../core/fs/search'
import { listPath, statPath } from './fs'

/**
 * The file explorer's search, bound to the stored tree.
 *
 * The walk itself is `core/fs/search.ts` — the same recursion `find` runs — so this module is
 * only the three decisions the page makes: it reads as `user` (so it sees the quarantine and
 * every file the model wrote), it shows dot entries (because the explorer does), and it searches
 * *inside* the directory the tree is showing rather than reporting that directory as a hit.
 *
 * Nothing is written and nothing is cached: a search is a read of the tree as it is, so a file
 * the model wrote one turn ago is found without a reload.
 */

/** What the results pane has to say, in the shapes it draws. */
export interface FileSearchOutcome {
	/** The hits, sorted by path so the list reads top-down like a browser. */
	matches: SearchMatch[]
	/** The POSIX message for a scope that does not exist, or `null`. */
	rootError: string | null
	/** Directories inside the scope that could not be listed. */
	unreadable: number
	truncatedMatches: boolean
	truncatedPaths: boolean
}

export async function searchFileTree(root: string, query: string): Promise<FileSearchOutcome> {
	const outcome = await searchTree(
		{
			stat: (path) => statPath(path, USER_ACCESS, ROOT),
			list: (path) => listPath(path, USER_ACCESS, ROOT, { hidden: true }),
		},
		{
			roots: [root],
			includeRoot: false,
			matches: (stat) => matchesNameQuery(stat.name, query),
		},
	)

	const failure = outcome.entries.find(
		(entry): entry is Extract<SearchEntry, { kind: 'error' }> => entry.kind === 'error',
	)
	const matches = outcome.entries
		.flatMap((entry) => (entry.kind === 'match' ? [entry.match] : []))
		.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

	return {
		matches,
		rootError: failure ? fsMessage(failure.error.error) : null,
		unreadable: outcome.unreadable,
		truncatedMatches: outcome.truncatedMatches,
		truncatedPaths: outcome.truncatedPaths,
	}
}
