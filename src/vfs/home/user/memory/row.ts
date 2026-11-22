import { MEMORY_DIR } from '../../../../core/fs/locations'
import { MODE_DIR_SHARED } from '../../../../core/fs/mode'
import { FS_GROUP } from '../../../../core/fs/types'
import type { Mount } from '../../../types'

/**
 * `~/memory` — the model's notes.
 *
 * Stored, not rendered: a note is a file the model writes and the user prunes. It sits directly
 * under home rather than in the system's data because a note is a document, the same way `skills`
 * is, and `ls ~` should show it.
 */
export const memoryMount: Mount = {
	path: MEMORY_DIR,
	kind: 'real',
	owner: 'user',
	group: FS_GROUP,
	// `drwxrwx--- user:agents`: the model writes here, and the user owns it.
	mode: MODE_DIR_SHARED,
	denied: 'fail',
	note: 'Your notes, shared by every chat. One file per note; the model writes one with remember.',
}
