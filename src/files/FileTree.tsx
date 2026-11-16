import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react'
import { fsMessage } from '../core/fs/errors'
import { USER_ACCESS } from '../core/fs/mode'
import { ROOT } from '../core/fs/path'
import type { FsStat } from '../core/fs/types'
import { listPath } from '../state/fs/fs'

/**
 * One level of indentation, in CSS tokens.
 *
 * The CSS owns the number (`--tree-step`): the step is the folder glyph plus the gap after it, so
 * a child's icon lands under its parent's label text and a level reads as an indent. Passing a
 * pixel count from here instead would mean the two files could disagree about the icon size.
 */
const indentFor = (depth: number): { paddingInlineStart: string } => ({
	paddingInlineStart: `calc(var(--tree-gutter) + ${depth} * var(--tree-step))`,
})

interface TreeProps {
	expanded: ReadonlySet<string>
	selected: string | null
	revision: number
	onToggle: (path: string) => void
	onOpen: (path: string) => void
}

/**
 * The directory tree.
 *
 * Directories only: a file is reached from the listing, and a tree that mixes both is one the
 * user has to read instead of scan. Children load when a node is first expanded and reload on
 * `revision`, so a delete elsewhere is reflected without a page reload.
 */
export function FileTree({ expanded, selected, revision, onToggle, onOpen }: TreeProps) {
	const [roots, setRoots] = useState<FsStat[]>([])
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		let cancelled = false
		void listPath(ROOT, USER_ACCESS, ROOT, { hidden: true })
			.then((entries) => {
				if (cancelled) return
				setRoots(entries.filter((entry) => entry.type === 'dir'))
				setError(null)
			})
			.catch((cause: unknown) => {
				if (cancelled) return
				setRoots([])
				setError(fsMessage(cause))
			})
		return () => {
			cancelled = true
		}
	}, [revision])

	if (error) return <p className="empty-text">{error}</p>

	return (
		<ul className="tree">
			{roots.map((entry) => (
				<TreeNode
					key={entry.path}
					path={entry.path}
					name={entry.name}
					depth={0}
					expanded={expanded}
					selected={selected}
					revision={revision}
					onToggle={onToggle}
					onOpen={onOpen}
				/>
			))}
		</ul>
	)
}

interface NodeProps extends TreeProps {
	path: string
	name: string
	depth: number
}

function TreeNode({ path, name, depth, expanded, selected, revision, onToggle, onOpen }: NodeProps) {
	const isExpanded = expanded.has(path)
	const [children, setChildren] = useState<FsStat[]>([])
	const [error, setError] = useState<string | null>(null)
	const indent = indentFor(depth)

	useEffect(() => {
		if (!isExpanded) return
		let cancelled = false
		void listPath(path, USER_ACCESS, ROOT, { hidden: true })
			.then((entries) => {
				if (cancelled) return
				setChildren(entries.filter((entry) => entry.type === 'dir'))
				setError(null)
			})
			.catch((cause: unknown) => {
				if (cancelled) return
				setChildren([])
				setError(fsMessage(cause))
			})
		return () => {
			cancelled = true
		}
	}, [path, isExpanded, revision])

	return (
		<li className="tree__node">
			<div
				className={`nav-row nav-row--tree tree__row${selected === path ? ' nav-row--selected' : ''}`}
				style={indent}
			>
				<button
					type="button"
					className="tree__toggle"
					aria-label={isExpanded ? `Collapse ${name}` : `Expand ${name}`}
					aria-expanded={isExpanded}
					onClick={() => onToggle(path)}
				>
					{isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
				</button>
				<button type="button" className="tree__label" onClick={() => onOpen(path)} title={path}>
					{isExpanded ? <FolderOpen size={15} /> : <Folder size={15} />}
					<span>{name}</span>
				</button>
			</div>

			{error && (
				<p className="tree__error" style={indent}>
					{error}
				</p>
			)}

			{isExpanded && children.length > 0 && (
				<ul className="tree__children">
					{children.map((child) => (
						<TreeNode
							key={child.path}
							path={child.path}
							name={child.name}
							depth={depth + 1}
							expanded={expanded}
							selected={selected}
							revision={revision}
							onToggle={onToggle}
							onOpen={onOpen}
						/>
					))}
				</ul>
			)}
		</li>
	)
}
