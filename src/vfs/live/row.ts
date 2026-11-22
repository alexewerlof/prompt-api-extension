import { LIVE_DIR } from '../../core/fs/locations'
import { FS_GROUP } from '../../core/fs/types'
import type { Mount } from '../types'

/**
 * `/live` — the open chat's pages as they are now.
 *
 * A block is frozen at capture, so the page as it is today gets a place of its own: `p1` is
 * `/live/p1.md` and the page on screen is `/live/tab.md`, both rendered from the tab when someone
 * reads them. A file rather than a tool, because reading a document already has a reader.
 */
export const liveMount: Mount = {
	path: LIVE_DIR,
	kind: 'virtual',
	provider: 'live',
	owner: 'user',
	group: FS_GROUP,
	// Read-only by construction: a page is read from its tab, and nothing here is stored.
	mode: 0o550,
	denied: 'fail',
	note: 'This chat’s pages as they are now, and tab.md for the page on screen. `live: false` means it could not be read.',
}
