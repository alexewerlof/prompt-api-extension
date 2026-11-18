import { USER_ACCESS } from '../core/fs/mode'
import { dirname, ROOT } from '../core/fs/path'
import { statPath } from '../state/fs/fs'

/**
 * What a path in the URL names.
 *
 * A route is one path, and the page draws two panes from it: a directory is the listing, a file
 * is the listing of the directory it is in plus the file itself. That is why the file pane and
 * the middle pane can never disagree — they are one fact, read twice.
 */
export interface FilesRoute {
	/** The directory the middle pane lists, and the tree shows as selected. */
	cwd: string
	/** The file the third pane reads, or `null` when the route names a directory. */
	file: string | null
}

/**
 * Read a path as a route, by asking the tree what it is.
 *
 * Asking rather than guessing from the name: a symlink, a directory without an extension and a
 * file called `Documents` all exist here, so the only reliable answer is a `stat`. It reads as
 * `user`, the same account the page lists with, and it follows a symlink to its target, so
 * `pages/p1` opens the capture it points at.
 *
 * A path that cannot be reached keeps its URL: the middle pane then shows the POSIX error, which
 * is the one thing that explains why the page is empty, and Back still works.
 */
export async function resolveFilesRoute(path: string): Promise<FilesRoute> {
	try {
		const stat = await statPath(path, USER_ACCESS, ROOT)
		if (stat.type === 'dir') return { cwd: path, file: null }
		return { cwd: dirname(path), file: path }
	} catch {
		return { cwd: path, file: null }
	}
}
