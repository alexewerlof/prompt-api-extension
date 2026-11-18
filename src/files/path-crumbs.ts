import { pathSegments, ROOT } from '../core/fs/path'

/** One folder in the path the middle pane's heading spells out, from the root to the one on screen. */
export interface PathCrumb {
	/** The folder's own name, with no slash: the slashes are drawn between the names, not by them. */
	name: string
	/** Where clicking it goes: the path ending at this folder. */
	path: string
	/** True for the directory on screen: the last name, and the one that is not a link. */
	current: boolean
}

/**
 * The path as crumbs, one per folder.
 *
 * Names only, because that is what the row navigates by: the slash in front of each name is
 * punctuation drawn by the view, and the root is not a crumb of its own — at `/` there are no
 * folders, so the row is the bare slash. A folder above the one on screen is a place the row can
 * go; the folder on screen is where it already is.
 */
export function pathCrumbs(path: string): PathCrumb[] {
	const segments = pathSegments(path)
	return segments.map((segment, index) => ({
		name: segment,
		path: `${ROOT}${segments.slice(0, index + 1).join(ROOT)}`,
		current: index === segments.length - 1,
	}))
}
