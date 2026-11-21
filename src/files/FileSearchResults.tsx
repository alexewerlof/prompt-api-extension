import { useEffect, useRef, useState } from 'react'
import { fsMessage } from '../core/fs/errors'
import { formatTimestamp } from '../core/fs/listing'
import { dirname, ROOT } from '../core/fs/path'
import { MAX_SEARCH_MATCHES, MAX_SEARCH_PATHS } from '../core/fs/search'
import type { FsStat } from '../core/fs/types'
import { formatBytes } from '../core/util'
import { searchFileTree, type FileSearchOutcome } from '../state/fs/search'
import { Notice } from '../app/components/Notice'
import { EntryIcon } from './EntryIcon'

/**
 * The middle pane while a search is running: the hits, in place of the listing.
 *
 * A results pane, not a second listing: it answers "where is it" with a location column, because
 * the hits come from every level of the scope and a row that printed only a name would leave the
 * user to work out which `notes.md` it was. The size and date are the same facts the listing
 * prints, and a timestamp of `-` means the same thing there and here.
 */

/** Typing a name is one intent; reading the tree on every keystroke is a cost nobody asked for. */
const SEARCH_DEBOUNCE_MS = 200

interface SearchResultsProps {
	/** The directory the search runs in. */
	root: string
	/** The query, already trimmed by the caller; never empty. */
	term: string
	revision: number
	selected: string | null
	onOpen: (entry: FsStat) => void
}

/**
 * Where a hit sits, relative to the scope: `.` for a file directly in it.
 *
 * The scope itself is the pane's heading, so repeating it in every row would spend the widest
 * column on the one part every row shares.
 */
function locationOf(root: string, path: string): string {
	const parent = dirname(path)
	if (parent === root) return '.'
	const relative =
		root === ROOT ? parent.slice(1) : parent.startsWith(`${root}${ROOT}`) ? parent.slice(root.length + 1) : parent
	return relative === '' ? '.' : relative
}

/** `1 match`, `3 matches` — the count the heading states. */
function countLabel(count: number): string {
	return `${count} ${count === 1 ? 'match' : 'matches'}`
}

export function FileSearchResults({ root, term, revision, selected, onOpen }: SearchResultsProps) {
	const [outcome, setOutcome] = useState<FileSearchOutcome | null>(null)
	const [searching, setSearching] = useState(true)
	const scroller = useRef<HTMLDivElement>(null)

	useEffect(() => {
		let cancelled = false
		setSearching(true)
		const timer = setTimeout(() => {
			void searchFileTree(root, term)
				.then((result) => {
					if (cancelled) return
					setOutcome(result)
					setSearching(false)
				})
				.catch((cause: unknown) => {
					if (cancelled) return
					setOutcome({
						matches: [],
						rootError: fsMessage(cause),
						unreadable: 0,
						truncatedMatches: false,
						truncatedPaths: false,
					})
					setSearching(false)
				})
		}, SEARCH_DEBOUNCE_MS)
		return () => {
			cancelled = true
			clearTimeout(timer)
		}
	}, [root, term, revision])

	useEffect(() => {
		// A new query is a new list, so the old offset would open it halfway down.
		if (scroller.current) scroller.current.scrollTop = 0
	}, [root, term])

	const matches = outcome?.matches ?? []
	const truncated = outcome?.truncatedMatches ?? false
	/** The heading reports the count, because the scope it searched is named by the prompt below. */
	const head = searching
		? 'Searching…'
		: matches.length === 0
			? 'No matches'
			: `${countLabel(matches.length)}${truncated ? '+' : ''}`

	if (outcome?.rootError) {
		return (
			<>
				<p className="files__pane-head" title={root}>
					{root}
				</p>
				<p className="empty-text">{outcome.rootError}</p>
			</>
		)
	}

	const unreadable = outcome?.unreadable ?? 0

	return (
		<>
			<p className="files__pane-head" aria-live="polite">
				{head}
			</p>

			{outcome && (truncated || outcome.truncatedPaths || unreadable > 0) && (
				<>
					{truncated && (
						<Notice shape="inline" tone="warn" role="status">
							Stopped after {MAX_SEARCH_MATCHES} matches. Search a narrower folder, or add a wildcard.
						</Notice>
					)}
					{outcome.truncatedPaths && (
						<Notice shape="inline" tone="warn" role="status">
							Stopped after {MAX_SEARCH_PATHS} paths. Search a narrower folder.
						</Notice>
					)}
					{unreadable > 0 && (
						<Notice shape="inline" tone="warn" role="status">
							Skipped {unreadable} {unreadable === 1 ? 'folder' : 'folders'} it could not read.
						</Notice>
					)}
				</>
			)}

			{matches.length === 0 ? (
				<p className="empty-text">{searching ? 'Searching…' : `No matches for “${term}”.`}</p>
			) : (
				<div className="listing__scroll" ref={scroller} aria-busy={searching}>
					<table className="table table--sticky listing" aria-label={`Search results in ${root}`}>
						<thead>
							<tr>
								<th scope="col">Name</th>
								<th scope="col">Location</th>
								<th scope="col" className="table__num">
									Size
								</th>
								<th scope="col">Modified</th>
							</tr>
						</thead>
						<tbody>
							{matches.map((match) => {
								const entry = match.stat
								const isDir = entry.type === 'dir'
								const title =
									entry.type === 'symlink' ? `${entry.path} → ${entry.target ?? '?'}` : entry.path
								const location = locationOf(root, entry.path)
								return (
									<tr
										key={entry.path}
										className={selected === entry.path ? 'table__row--selected' : undefined}
									>
										<td>
											<button
												type="button"
												className={`listing__name${isDir ? ' listing__name--dir' : ''}`}
												onClick={() => onOpen(entry)}
												title={title}
											>
												<EntryIcon entry={entry} />
												<span>{entry.name}</span>
											</button>
										</td>
										<td className="table__muted">
											<span className="search-results__where" title={location}>
												{location}
											</span>
										</td>
										{/* A directory has no size and a symlink's is the length of its target,
										    so neither prints a number that would read as a file's bytes. */}
										<td className="table__num">
											{entry.type === 'file' ? formatBytes(entry.size) : '—'}
										</td>
										<td className="table__muted">{formatTimestamp(entry.mtime)}</td>
									</tr>
								)
							})}
						</tbody>
					</table>
				</div>
			)}
		</>
	)
}
