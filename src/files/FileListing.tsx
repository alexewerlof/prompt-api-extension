import { useEffect, useState } from 'react'
import { FileText, Folder, Link2, Trash2 } from 'lucide-react'
import { fsMessage } from '../core/fs/errors'
import { formatTimestamp } from '../core/fs/listing'
import { canRead, canWrite, LM_ACCESS, modeString, USER_ACCESS } from '../core/fs/mode'
import { isMountAncestor, MOUNTS } from '../core/fs/mounts'
import { ROOT } from '../core/fs/path'
import type { FsStat } from '../core/fs/types'
import { formatBytes } from '../core/util'
import { listPath, removePath } from '../state/fs/fs'

interface ListingProps {
	path: string
	revision: number
	selected: string | null
	onOpen: (entry: FsStat) => void
	onDeleted: (path: string) => void
}

/**
 * What the model may do here, in one phrase — the reason the mode column is worth showing.
 *
 * The panel and Settings act as the user, who is root, so a mode only ever describes the
 * model. This column is where that stops being an implementation detail.
 */
function modelAccess(entry: FsStat): string {
	if (entry.type === 'symlink') return 'follows'
	const read = canRead(entry, LM_ACCESS)
	const write = canWrite(entry, LM_ACCESS)
	if (read && write) return 'read/write'
	if (read) return 'read'
	if (write) return 'write'
	return 'none'
}

/**
 * The icon for one entry.
 *
 * A directory is a folder, not a document: the icon is the fastest way to tell what a click
 * will do — open a listing or show a file — so a folder drawn as a page is a lie the eye has to
 * re-read from the mode column.
 */
function EntryIcon({ entry }: { entry: FsStat }) {
	if (entry.type === 'dir') return <Folder size={14} />
	if (entry.type === 'symlink') return <Link2 size={14} />
	return <FileText size={14} />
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
 * `ls -l`, plus the one column `ls` cannot know: what the model may do.
 *
 * Deleting asks in place rather than through a modal: the row is the thing being removed, so
 * the confirmation belongs on it, and a native dialog would be the only one in the app.
 */
export function FileListing({ path, revision, selected, onOpen, onDeleted }: ListingProps) {
	const [entries, setEntries] = useState<FsStat[]>([])
	const [loadError, setLoadError] = useState<string | null>(null)
	/** A failed delete: kept apart from the listing so the failure does not wipe what it is about. */
	const [actionError, setActionError] = useState<string | null>(null)
	const [confirming, setConfirming] = useState<string | null>(null)
	const [busy, setBusy] = useState<string | null>(null)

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
				<p className="notice notice--inline notice--bad" role="alert">
					{actionError}
				</p>
			)}
			{/* The table is flow content inside its own scroller: a table given the pane's height
			    distributes the slack across its rows, which would leave one file per screen. */}
			<div className="listing__scroll">
				<table className="table table--sticky listing">
					<thead>
						<tr>
							<th scope="col">Name</th>
							<th scope="col">Mode</th>
							<th scope="col">Owner</th>
							<th scope="col" className="table__num">
								Size
							</th>
							<th scope="col">Modified</th>
							<th scope="col" title="What the model may do with this entry">
								Model
							</th>
							<th scope="col">
								<span className="sr-only">Delete</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{entries.map((entry) => {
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
									<td className="table__muted">
										{entry.type === 'symlink' ? '—' : formatTimestamp(entry.mtime)}
									</td>
									<td className="table__muted">{modelAccess(entry)}</td>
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
