import { FileText, Folder, Link2 } from 'lucide-react'
import type { FsStat } from '../core/fs/types'

/**
 * The icon for one entry, wherever an entry is drawn.
 *
 * A directory is a folder, not a document: the icon is the fastest way to tell what a click
 * will do — open a listing or show a file — so a folder drawn as a page is a lie the eye has to
 * re-read from the mode column. The listing and the search results share this so the same entry
 * cannot look like two different things.
 */
export function EntryIcon({ entry, size = 14 }: { entry: FsStat; size?: number }) {
	if (entry.type === 'dir') return <Folder size={size} />
	if (entry.type === 'symlink') return <Link2 size={size} />
	return <FileText size={size} />
}
