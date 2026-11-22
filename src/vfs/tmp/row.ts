import { SCRATCH } from '../../core/fs/locations'
import { MODE_DIR_SCRATCH } from '../../core/fs/mode'
import { FS_GROUP } from '../../core/fs/types'
import type { Mount } from '../types'

/**
 * How much scratch may hold, in bytes, across every file in it.
 *
 * `chrome.storage.session` is 10 MB and is shared with the page handoff and the omnibox prompt,
 * so a scratch file cannot be allowed to spend the area a running turn depends on. Two million
 * characters is about four times the biggest message a chat window can hold, which is more
 * scratch than a session's work needs, and a write past it is refused with `ENOSPC` — the
 * answer a full disk gives, which is the one a model already knows how to react to.
 */
export const SCRATCH_MAX_BYTES = 2_000_000

/**
 * `/tmp` — scratch, and nothing beyond this browser run.
 *
 * The row is here beside the cap because they are one decision: how long a place remembers
 * something. `storage: 'session'` is the whole of "cleared on restart" — nothing empties it at
 * boot, so reopening the panel cannot lose a file a chat just wrote, and a browser restart cannot
 * keep one.
 */
export const scratchMount: Mount = {
	path: SCRATCH,
	kind: 'real',
	// Session storage, not the database: scratch is cleared by the browser when it restarts and
	// when the extension is reloaded or updated, so nothing here has to empty it — and reopening
	// the panel cannot lose a file a chat just wrote.
	storage: 'session',
	owner: 'user',
	group: FS_GROUP,
	mode: MODE_DIR_SCRATCH,
	denied: 'fail',
	note: 'Scratch. Gone when the browser restarts or the extension is reloaded.',
}
