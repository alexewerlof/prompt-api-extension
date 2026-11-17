import { Fragment, useCallback, useEffect, useState } from 'react'
import { ChevronRight, FolderTree, RefreshCw } from 'lucide-react'
import { USER_ACCESS } from '../core/fs/mode'
import { dirname, ROOT } from '../core/fs/path'
import type { FsStat } from '../core/fs/types'
import { statPath } from '../state/fs/fs'
import { settingsStatusStore } from '../state/settings'
import { useStore } from '../app/useStore'
import { FileContent } from './FileContent'
import { FileListing } from './FileListing'
import { FileTree } from './FileTree'

/**
 * The file explorer.
 *
 * A diagnostic surface, not a second editor: it shows the tree the model works in — modes,
 * owners, links and the files that are rendered rather than stored — and lets the user delete
 * what should not be there. It reads as `user`, the account that owns the browser, so it can
 * see the capture quarantine and every file the model wrote; the mode and owner columns are
 * what say what the agent itself may do, and `/etc/passwd` says who `lm` is.
 */
export function FilesApp() {
	const status = useStore(settingsStatusStore)
	const [cwd, setCwd] = useState<string>(ROOT)
	const [file, setFile] = useState<string | null>(null)
	const [selected, setSelected] = useState<string | null>(ROOT)
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([ROOT]))
	const [revision, setRevision] = useState(0)

	const refresh = useCallback(() => setRevision((value) => value + 1), [])

	/** Open every ancestor, so the tree shows the directory the middle pane is in. */
	const reveal = useCallback((path: string) => {
		setExpanded((current) => {
			const next = new Set(current)
			let node = path
			while (node !== ROOT) {
				next.add(node)
				node = dirname(node)
			}
			next.add(ROOT)
			return next
		})
	}, [])

	const openDirectory = useCallback(
		(path: string) => {
			setCwd(path)
			setFile(null)
			setSelected(path)
			reveal(path)
		},
		[reveal],
	)

	const openFile = useCallback((path: string) => {
		setFile(path)
		setSelected(path)
	}, [])

	/**
	 * A link is a name, so the pane follows it to learn whether it opens a directory:
	 * `pages/p1` points at a file today, but a shared directory would point at a directory.
	 */
	const openEntry = useCallback(
		(entry: FsStat) => {
			if (entry.type !== 'symlink') {
				if (entry.type === 'dir') openDirectory(entry.path)
				else openFile(entry.path)
				return
			}
			void statPath(entry.path, USER_ACCESS, ROOT)
				.then((target) => (target.type === 'dir' ? openDirectory(entry.path) : openFile(entry.path)))
				.catch(() => openFile(entry.path))
		},
		[openDirectory, openFile],
	)

	const toggle = useCallback((path: string) => {
		setExpanded((current) => {
			const next = new Set(current)
			if (next.has(path)) next.delete(path)
			else next.add(path)
			return next
		})
	}, [])

	const deleted = useCallback(
		(path: string) => {
			if (file === path || (file !== null && file.startsWith(`${path}/`))) setFile(null)
			if (path === cwd || cwd.startsWith(`${path}/`)) {
				const parent = dirname(path)
				setCwd(parent)
				setSelected(parent)
				reveal(parent)
			}
			refresh()
		},
		[cwd, file, refresh, reveal],
	)

	// A page opened before the tree exists has nothing to show, so the first listing waits.
	useEffect(() => {
		if (status === 'ready') refresh()
	}, [status, refresh])

	if (status !== 'ready') return <div className="page page--loading files">Loading files…</div>

	return (
		<div className="page files">
			<header className="files__bar">
				<div className="files__brand">
					<FolderTree size={16} />
					<span>Files</span>
				</div>
				<Breadcrumb path={cwd} onOpen={openDirectory} />
				<div className="files__actions">
					<button
						type="button"
						className="button button--ghost button--sm"
						onClick={refresh}
						title="Read the tree again"
					>
						<RefreshCw size={14} />
						Refresh
					</button>
				</div>
			</header>

			<div className="files__panes">
				<section className="files__pane files__pane--tree" aria-label="Directory tree">
					<p className="files__pane-head">Tree</p>
					<FileTree
						expanded={expanded}
						selected={selected}
						revision={revision}
						onToggle={toggle}
						onOpen={openDirectory}
					/>
				</section>

				<section className="files__pane" aria-label="Directory contents">
					<p className="files__pane-head" title={cwd}>
						{cwd}
					</p>
					<FileListing
						path={cwd}
						revision={revision}
						selected={selected}
						onOpen={openEntry}
						onDeleted={deleted}
					/>
				</section>

				<section className="files__pane" aria-label="File contents">
					<p className="files__pane-head" title={file ?? undefined}>
						{file ?? 'Contents'}
					</p>
					<FileContent path={file} revision={revision} />
				</section>
			</div>
		</div>
	)
}

/** The path of the middle pane, one click per ancestor. */
function Breadcrumb({ path, onOpen }: { path: string; onOpen: (path: string) => void }) {
	const segments = path === ROOT ? [] : path.slice(1).split('/')
	return (
		<nav className="breadcrumb" aria-label="Current directory">
			<button type="button" className="breadcrumb__crumb" onClick={() => onOpen(ROOT)} title="Root">
				/
			</button>
			{segments.map((segment, index) => {
				const target = `/${segments.slice(0, index + 1).join('/')}`
				const current = index === segments.length - 1
				return (
					<Fragment key={target}>
						<ChevronRight size={13} className="breadcrumb__sep" aria-hidden="true" />
						<button
							type="button"
							className={`breadcrumb__crumb${current ? ' breadcrumb__crumb--current' : ''}`}
							aria-current={current ? 'page' : undefined}
							onClick={() => onOpen(target)}
						>
							{segment}
						</button>
					</Fragment>
				)
			})}
		</nav>
	)
}
