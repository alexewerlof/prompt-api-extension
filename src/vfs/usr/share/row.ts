import { SYSTEM_SHARE } from '../../../core/fs/locations'
import { FS_GROUP } from '../../../core/fs/types'
import type { Mount } from '../../types'

/**
 * `/usr/share` — the shared system prompt.
 *
 * Rendered from `./system.md` in the bundle, which is the file the build ships: the text every
 * request starts with, at the path a Linux package puts documentation. Settings → Context links
 * here instead of printing it, so the document the model is given and the document the user reads
 * are one thing.
 */
export const systemMount: Mount = {
	path: SYSTEM_SHARE,
	kind: 'virtual',
	provider: 'system',
	owner: 'user',
	group: FS_GROUP,
	mode: 0o550,
	denied: 'fail',
	note: 'The system prompt every agent appends to. Read-only; it ships with the build.',
}
