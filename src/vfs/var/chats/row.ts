import { CHAT_ROOT } from '../../../core/fs/locations'
import { MODE_DIR } from '../../../core/fs/mode'
import { FS_GROUP } from '../../../core/fs/types'
import type { Mount } from '../../types'

/**
 * `/var/chats` — the stored chats.
 *
 * Every stored chat has a directory, and it is **real**: it has a mode, it is the shell's working
 * directory for that chat, and a user can write in it. Everything a chat *holds* (`history.jsonl`,
 * `transcript.md`, `pages/`, `pastes/`) is rendered from the database inside it, which is why the
 * mount both stores directories and renders `index.md` beside them.
 */
export const chatsMount: Mount = {
	path: CHAT_ROOT,
	kind: 'real',
	provider: 'chats',
	owner: 'user',
	group: FS_GROUP,
	mode: MODE_DIR,
	denied: 'fail',
	note: 'Stored chats. The open one is your working directory.',
}
