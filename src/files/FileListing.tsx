import { useEffect, useMemo, useState } from 'react'
import { ListSortAscending, ListSortDescending, Trash2 } from 'lucide-react'
import { fsMessage } from '../core/fs/errors'
import { formatTimestamp, sortListing, type ListingSort, type ListingSortKey } from '../core/fs/listing'
import { modeString, USER_ACCESS } from '../core/fs/mode'
import { isMountAncestor, MOUNTS } from '../core/fs/mounts'
import { ROOT } from '../core/fs/path'
import type { FsStat } from '../core/fs/types'
import { formatBytes } from '../core/util'
import { listPath, removePath } from '../state/fs/fs'
import { Notice } from '../app/components/Notice'
import { EntryIcon } from './EntryIcon'

interface ListingProps {
	path: string
	revision: number
	selected: string | null
	/** Which column the table is in. The page owns it, so walking into a folder keeps it. */
	sort: ListingSort
	onSort: (key: ListingSortKey) => void
	onOpen: (entry: FsStat) => void
	onDeleted: (path: string) => void
}

/**
 * The headings, in `ls -l`'s order, each naming the column it sorts by.
 *
 * The delete cell has no heading of its own — it is an action, not a fact — so it is written
 * apart from this list rather than as an entry that has to say "not sortable".
 */
const SORTABLE_COLUMNS: ReadonlyArray<{ key: ListingSortKey; label: string; numeric?: true }> = [
	{ key: 'name', label: 'Name' },
	{ key: 'mode', label: 'Mode' },
	{ key: 'owner', label: 'Owner' },
	{ key: 'size', label: 'Size', numeric: true },
	{ key: 'mtime', label: 'Modified' },
]

/**
 * The mark that says which column is in use and which end of it comes first.
 *
 * One icon per direction rather than one arrow turned over: Lucide's `list-sort-*` pair draws
 * lines that shorten toward the end the list runs to, which says "this column, this way" and
 * not merely "an arrow" — and a real icon is legible at 12px where a rotated triangle was a
 * smudge.
 */
function SortMark({ sort, column }: { sort: ListingSort; column: ListingSortKey }) {
	const active = sort.key === column
	const descending = active && sort.descending
	const Mark = descending ? ListSortDescending : ListSortAscending
	return (
		<Mark
			size={12}
			className="table__sort-mark"
			aria-hidden="true"
			data-direction={active ? (descending ? 'descending' : 'ascending') : 'none'}
		/>
	)
}

/**
 * Whether an entry is part of the tree itself rather than something in it.
 *
 * A mount point and any directory holding one are the filesystem's frame: the tree is rebuilt on
 * the next boot, but only empty, so offering to delete `/proc` would offer to lose the shape. A
 * rendered path is refused by `removePath` anyway; hiding its button says so before the click.
 */
function isStructural(entry: FsStat): boolean {
	return (
		entry.inode.startsWith('virtual:') ||
		MOUNTS.some((mount) => mount.path === entry.path) ||
		isMountAncestor(entry.path)
	)
}

/**
 * `ls -l`, with the delete action each row earns.
 *
 * The columns are the ones `ls -l` prints and nothing more: the owner and the mode already say
 * what the agent may do with an entry, because `lm` is an ordinary account in the group `agents`
 * and `/etc/passwd` says so. A derived "model access" column was a second opinion of the same
 * bits, and it read as if "Model" meant the language model in use.
 *
 * Deleting asks in place rather than through a modal: the row is the thing being removed, so
 * the confirmation belongs on it, and a native dialog would be the only one in the app.
 */
export function FileListing({ path, revision, selected, sort, onSort, onOpen, onDeleted }: ListingProps) {
	const [entries, setEntries] = useState<FsStat[]>([])
	const [loadError, setLoadError] = useState<string | null>(null)
	/** A failed delete: kept apart from the listing so the failure does not wipe what it is about. */
	const [actionError, setActionError] = useState<string | null>(null)
	const [confirming, setConfirming] = useState<string | null>(null)
	const [busy, setBusy] = useState<string | null>(null)

	const rows = useMemo(() => sortListing(entries, sort), [entries, sort])

	useEffect(() => {
		let cancelled = false
		void listPath(path, USER_ACCESS, ROOT, { hidden: true })
			.then((found) => {
				if (cancelled) return
				setEntries(found)
				setLoadError(null)
			})
			.catch((cause: unknown) => {
				if (cancelled) return
				setEntries([])
				setLoadError(fsMessage(cause))
			})
		return () => {
			cancelled = true
		}
	}, [path, revision])

	const remove = async (entry: FsStat) => {
		setBusy(entry.path)
		try {
			// The user confirmed this exact row, so a directory goes with everything in it.
			await removePath(entry.path, USER_ACCESS, ROOT, { recursive: true })
			setConfirming(null)
			setActionError(null)
			onDeleted(entry.path)
		} catch (cause) {
			setActionError(fsMessage(cause))
		} finally {
			setBusy(null)
		}
	}

	if (loadError) return <p className="empty-text">{loadError}</p>
	if (entries.length === 0) return <p className="empty-text">This directory is empty.</p>

	return (
		<>
			{actionError && (
				<Notice shape="inline" tone="bad" role="alert">
					{actionError}
				</Notice>
			)}
			{/* The table is flow content inside its own scroller: a table given the pane's height
			    distributes the slack across its rows, which would leave one file per screen. */}
			<div className="listing__scroll">
				<table className="table table--sticky listing">
					<thead>
						<tr>
							{SORTABLE_COLUMNS.map((column) => {
								const active = sort.key === column.key
								return (
									<th
										key={column.key}
										scope="col"
										className={column.numeric ? 'table__num' : undefined}
										aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'}
									>
										<button
											type="button"
											className="table__sort"
											onClick={() => onSort(column.key)}
										>
											{column.label}
											<SortMark sort={sort} column={column.key} />
										</button>
									</th>
								)
							})}
							<th scope="col">
								<span className="sr-only">Delete</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((entry) => {
							const isDir = entry.type === 'dir'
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
											title={
												entry.type === 'symlink'
													? `${entry.path} → ${entry.target ?? '?'}`
													: entry.path
											}
										>
											<EntryIcon entry={entry} />
											<span>{entry.name}</span>
										</button>
									</td>
									<td>
										<code className="table__mono">{modeString(entry.type, entry.mode)}</code>
									</td>
									<td className="table__muted">
										{entry.owner}:{entry.group}
									</td>
									<td className="table__num">{formatBytes(entry.size)}</td>
									{/* `-` is the timestamp of an entry with no time of its own: a symlink, or a
									    rendered file whose source carries none. */}
									<td className="table__muted">{formatTimestamp(entry.mtime)}</td>
									<td className="listing__actions">
										{isStructural(entry) ? null : confirming === entry.path ? (
											<span className="listing__confirm">
												<button
													type="button"
													className="button button--danger button--sm"
													disabled={busy === entry.path}
													onClick={() => void remove(entry)}
												>
													{isDir ? 'Delete folder' : 'Delete'}
												</button>
												<button
													type="button"
													className="button button--ghost button--sm"
													onClick={() => setConfirming(null)}
												>
													Cancel
												</button>
											</span>
										) : (
											<button
												type="button"
												className="button button--ghost button--sm button--icon"
												aria-label={`Delete ${entry.name}`}
												title={
													isDir
														? 'Delete this folder and everything in it'
														: 'Delete this file'
												}
												onClick={() => setConfirming(entry.path)}
											>
												<Trash2 size={14} />
											</button>
										)}
									</td>
								</tr>
							)
						})}
					</tbody>
				</table>
			</div>
		</>
	)
}
