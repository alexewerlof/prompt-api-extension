import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { FolderTree, RefreshCw } from 'lucide-react'
import { filesUrl, parseFilesHash } from '../core/files-route'
import { DEFAULT_LISTING_SORT, nextListingSort, type ListingSort, type ListingSortKey } from '../core/fs/listing'
import { USER_ACCESS } from '../core/fs/mode'
import { dirname, ROOT } from '../core/fs/path'
import type { FsStat } from '../core/fs/types'
import { spanLimits } from '../app/resize'
import { usePaneResize } from '../app/use-pane-resize'
import { statPath } from '../state/fs/fs'
import { reload as reloadTree } from '../state/fs/store'
import { watchDatabase } from '../state/db/bus'
import { listChatHeaders } from '../state/db/chats'
import { deleteConversation } from '../state/database'
import { chatSegment, CHAT_ROOT } from '../core/fs/mounts'
import { settingsStatusStore } from '../state/settings'
import { useStore } from '../app/useStore'
import { FileContent } from './FileContent'
import { FileListing } from './FileListing'
import { FileSearch } from './FileSearch'
import { FileSearchResults } from './FileSearchResults'
import { FileTree } from './FileTree'
import { TerminalPane } from './TerminalPane'
import { resolveFilesRoute, type FilesRoute } from './route'

export interface FilesAppProps {
	/** What the URL named when the page loaded; the first paint is drawn from it. */
	initialRoute: FilesRoute
	/** The path as it was typed, so a non-canonical fragment can be rewritten on mount. */
	initialPath: string
}

/**
 * The file explorer.
 *
 * A diagnostic surface, not a second editor: it shows the tree the model works in — modes,
 * owners, links and the files that are rendered rather than stored — and lets the user delete
 * what should not be there. It reads as `user`, the account that owns the browser, so it can
 * see the capture quarantine and every file the model wrote; the mode and owner columns are
 * what say what the agent itself may do, and `/etc/passwd` says who `lm` is.
 *
 * **The URL is the route.** One path in the fragment names what the two right panes show: a
 * directory is the listing, a file is that file beside the listing of its directory. So reload
 * and Back land on the same pair of panes, a file can be linked to, and the path in the middle
 * pane's heading can never describe a directory the listing is not in. The search is deliberately
 * not in the URL: a query is a keystroke by keystroke act, and giving each one a history entry
 * would leave Back walking through spellings instead of places.
 */
export function FilesApp({ initialRoute, initialPath }: FilesAppProps) {
	const status = useStore(settingsStatusStore)
	const [cwd, setCwd] = useState<string>(initialRoute.cwd)
	const [file, setFile] = useState<string | null>(initialRoute.file)
	const [query, setQuery] = useState('')
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([ROOT]))
	const [revision, setRevision] = useState(0)
	/**
	 * The listing's order. It lives here rather than in `FileListing` because that component is
	 * keyed by the directory — a fresh listing per folder — while the column the user picked is
	 * theirs across folders. In memory only: a reload opens at `ls`'s own, as the pane sizes do.
	 */
	const [listingSort, setListingSort] = useState<ListingSort>(DEFAULT_LISTING_SORT)
	/**
	 * The newest navigation. A `stat` is asynchronous, so two fast clicks can resolve out of
	 * order; the older answer is dropped rather than allowed to paint over the newer one.
	 */
	const routeToken = useRef(0)
	/** The grid itself: a seam measures the panes it sits between, so it needs the box holding them. */
	const panesRef = useRef<HTMLDivElement>(null)

	/**
	 * What the DOM says about a column seam.
	 *
	 * The listing is the give-way either way: the tree's edge and the contents' edge both have to
	 * come out of the column between them, so whichever pane is dragged, the middle one absorbs the
	 * change and its own floor is what stops the drag.
	 */
	const measureColumn = (side: 'tree' | 'contents') => {
		const panes = panesRef.current
		const tree = panes?.querySelector('.files__pane--tree')
		const listing = panes?.querySelector('.files__pane--listing')
		const contents = panes?.querySelector('.files__pane--contents')
		if (!tree || !listing || !contents) return null
		const region = side === 'tree' ? tree : contents
		const size = region.getBoundingClientRect().width
		return {
			size,
			limits: spanLimits({
				size,
				giveWaySize: listing.getBoundingClientRect().width,
				sizeFloor: Number.parseFloat(getComputedStyle(region).minWidth) || 0,
				giveWayFloor: Number.parseFloat(getComputedStyle(listing).minWidth) || 0,
			}),
		}
	}

	/**
	 * The two column seams. Each is pinned to the edge of the pane it resizes — the tree to the
	 * left, the contents to the right — so a drag toward that edge grows it and the arrow keys
	 * mirror the gesture. The sizes are in memory only: a reload opens at the stylesheet's widths,
	 * exactly as the composer's height does.
	 */
	const treeResize = usePaneResize({
		axis: 'column',
		anchor: 'start',
		label: 'Resize tree',
		title: 'Drag to resize · double-click to reset',
		measure: () => measureColumn('tree'),
	})
	const contentsResize = usePaneResize({
		axis: 'column',
		anchor: 'end',
		label: 'Resize contents',
		title: 'Drag to resize · double-click to reset',
		measure: () => measureColumn('contents'),
	})

	/** The dragged widths, written as the variables the grid reads. `null` is the stylesheet's own. */
	const paneStyle = {
		...(treeResize.size === null ? {} : { '--files-tree-width': `${treeResize.size}px` }),
		...(contentsResize.size === null ? {} : { '--files-file-width': `${contentsResize.size}px` }),
	} as CSSProperties

	const refresh = useCallback(() => setRevision((value) => value + 1), [])

	/**
	 * Read everything again: the dent tree from the database, then every pane.
	 *
	 * The tree is loaded once and kept in memory, so a write made elsewhere — a page added in
	 * the panel, a chat deleted in Settings — is invisible until it is reloaded. That is what
	 * Refresh does, and what the database channel does for the user.
	 */
	const reread = useCallback(() => {
		void reloadTree().then(() => refresh())
	}, [refresh])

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

	const applyRoute = useCallback(
		(route: FilesRoute) => {
			setCwd(route.cwd)
			setFile(route.file)
			reveal(route.cwd)
		},
		[reveal],
	)

	/**
	 * Go to a path as a route, and give it a history entry.
	 *
	 * The URL is written before the tree is asked what the path is, so the fragment is right the
	 * moment the click lands and a slow listing cannot leave the bar naming the previous place.
	 */
	const navigate = useCallback(
		(path: string) => {
			const url = filesUrl(window.location.href, path)
			if (window.location.href !== url) window.history.pushState(null, '', url)
			// A directory is a new place, so the search that was pointing at the old one ends.
			setQuery('')
			const token = ++routeToken.current
			void resolveFilesRoute(path).then((route) => {
				if (token !== routeToken.current) return
				applyRoute(route)
			})
		},
		[applyRoute],
	)

	/**
	 * Open a file in the third pane without leaving the middle one.
	 *
	 * The listing or the results stay as they were, because the user is comparing what is there:
	 * clearing a search on every file click would make the results useless for their one job. It
	 * is still a history entry, so Back returns to the previous file and Forward to this one.
	 */
	const openFile = useCallback((path: string) => {
		setFile(path)
		const url = filesUrl(window.location.href, path)
		if (window.location.href !== url) window.history.pushState(null, '', url)
	}, [])

	/**
	 * A link is a name, so the pane follows it to learn whether it opens a directory:
	 * `pages/p1` points at a file today, but a shared directory would point at a directory.
	 */
	const openEntry = useCallback(
		(entry: FsStat) => {
			if (entry.type !== 'symlink') {
				if (entry.type === 'dir') navigate(entry.path)
				else openFile(entry.path)
				return
			}
			void statPath(entry.path, USER_ACCESS, ROOT)
				.then((target) => (target.type === 'dir' ? navigate(entry.path) : openFile(entry.path)))
				.catch(() => openFile(entry.path))
		},
		[navigate, openFile],
	)

	const toggle = useCallback((path: string) => {
		setExpanded((current) => {
			const next = new Set(current)
			if (next.has(path)) next.delete(path)
			else next.add(path)
			return next
		})
	}, [])

	/**
	 * The entry is gone, so the route that named it must be too.
	 *
	 * The current entry is **replaced**, never pushed: Back is for returning to a place, and a
	 * place that no longer exists would only show the error a second time.
	 */
	const deleted = useCallback(
		(path: string) => {
			// A chat's directory is the chat: removing it removes the chat, never only its place in
			// the tree — otherwise history would list a chat with no files and the next boot would
			// rebuild the directory it just lost.
			if (dirname(path) === CHAT_ROOT) {
				const segment = path.slice(CHAT_ROOT.length + 1)
				void listChatHeaders().then(async (chats) => {
					const chat = chats.find((entry) => chatSegment(entry.id) === segment)
					if (chat) await deleteConversation(chat.id)
					reread()
				})
			}
			const nextCwd = cwd === path || cwd.startsWith(`${path}/`) ? dirname(path) : cwd
			const insideDeleted = file !== null && (file === path || file.startsWith(`${path}/`))
			const insideNewCwd = file !== null && (nextCwd === ROOT ? true : file.startsWith(`${nextCwd}/`))
			const nextFile = insideDeleted || !insideNewCwd ? null : file

			setCwd(nextCwd)
			setFile(nextFile)
			reveal(nextCwd)

			const url = filesUrl(window.location.href, nextFile ?? nextCwd)
			if (window.location.href !== url) window.history.replaceState(null, '', url)
			// A resolve still in flight belongs to the world before the delete.
			routeToken.current += 1
			reread()
		},
		[cwd, file, reread, reveal],
	)

	// The page opened on a path from the URL: its ancestors have to be open on the first paint.
	useEffect(() => {
		reveal(initialRoute.cwd)
	}, [initialRoute.cwd, reveal])

	// A page opened before the tree exists has nothing to show, so the first listing waits.
	useEffect(() => {
		if (status === 'ready') reread()
	}, [status, reread])

	// A write in the panel — a page added, a chat deleted — reaches this page as one message.
	useEffect(() => {
		return watchDatabase((scope) => {
			if (scope === 'chats' || scope === 'pages' || scope === 'fs') reread()
		})
	}, [reread])

	/**
	 * The URL is the router, and the browser owns it.
	 *
	 * On mount the fragment is rewritten to its canonical form (`#/etc/` is `#/etc`), which
	 * `replaceState` does without leaving an entry, so Back still walks the places the user went.
	 * Back and Forward then arrive as `popstate` (and `hashchange` for a fragment-only move): both
	 * handlers read the fragment and apply it, and neither pushes, because the history entry is
	 * already the one being restored.
	 */
	useEffect(() => {
		const canonical = filesUrl(window.location.href, initialPath)
		if (window.location.href !== canonical) window.history.replaceState(null, '', canonical)

		const sync = () => {
			const path = parseFilesHash(window.location.hash)
			const url = filesUrl(window.location.href, path)
			if (window.location.href !== url) window.history.replaceState(null, '', url)
			// A restored route is a restored place, so a search left over from the previous one
			// would be pointing at a directory that is no longer on screen.
			setQuery('')
			const token = ++routeToken.current
			void resolveFilesRoute(path).then((route) => {
				if (token !== routeToken.current) return
				applyRoute(route)
			})
		}

		window.addEventListener('popstate', sync)
		window.addEventListener('hashchange', sync)
		return () => {
			window.removeEventListener('popstate', sync)
			window.removeEventListener('hashchange', sync)
		}
	}, [applyRoute, initialPath])

	if (status !== 'ready') return <div className="page page--loading files">Loading files…</div>

	const searching = query.trim() !== ''

	return (
		<div className="page files">
			<header className="files__bar">
				<div className="files__brand">
					<FolderTree size={16} />
					<span>Files</span>
				</div>
				<div className="files__actions">
					<button
						type="button"
						className="button button--ghost button--sm"
						onClick={reread}
						title="Read the tree again"
					>
						<RefreshCw size={14} />
						Refresh
					</button>
					<FileSearch scope={cwd} value={query} onChange={setQuery} />
				</div>
			</header>

			<div
				className={`files__panes${file === null ? ' files__panes--no-file' : ''}`}
				ref={panesRef}
				style={paneStyle}
			>
				<section className="files__pane files__pane--tree" aria-label="Directory tree">
					{/* The seam sits on this pane's trailing edge: it moves the tree, and the column
					    beside it is what gives way. */}
					<div
						className={`files__separator files__separator--tree separator separator--column${treeResize.resizing ? ' separator--dragging' : ''}`}
						{...treeResize.separatorProps}
					/>
					{/* No heading: the tree is a map of the folders, and a label saying "Tree" above a tree
					    spends a row on the one thing the pane's shape already says. The column therefore
					    starts at the bar, while the two beside it name what they list. */}
					<FileTree
						expanded={expanded}
						selected={cwd}
						revision={revision}
						onToggle={toggle}
						onOpen={navigate}
					/>
				</section>

				<section
					className="files__pane files__pane--listing"
					aria-label={searching ? 'Search results' : 'Directory contents'}
				>
					{' '}
					{searching ? (
						<FileSearchResults
							root={cwd}
							term={query.trim()}
							revision={revision}
							selected={file}
							onOpen={openEntry}
						/>
					) : (
						/* No heading: the path is the prompt in the terminal's head, so this pane starts
						   at the bar with the tree and the two read as one column each. */
						<FileListing
							key={cwd}
							path={cwd}
							revision={revision}
							selected={file}
							sort={listingSort}
							onSort={(key: ListingSortKey) => setListingSort((current) => nextListingSort(current, key))}
							onOpen={openEntry}
							onDeleted={deleted}
						/>
					)}
				</section>

				{/* The file pane exists only when there is a file: an empty pane is a column of nothing
				    that the user has to read past, and with no file there is nothing to name, copy or
				    scroll. Its seam goes with it, so the listing takes the room. */}
				{file !== null && (
					<section className="files__pane files__pane--contents" aria-label="File contents">
						<div
							className={`files__separator files__separator--contents separator separator--column${contentsResize.resizing ? ' separator--dragging' : ''}`}
							{...contentsResize.separatorProps}
						/>
						<FileContent path={file} revision={revision} />
					</section>
				)}

				{/* The shell is mounted inside the directory on screen — it has no `cd` — and its head
				    carries that directory's path, so the prompt and the folder are one row. */}
				<TerminalPane cwd={cwd} onNavigate={navigate} />
			</div>
		</div>
	)
}
