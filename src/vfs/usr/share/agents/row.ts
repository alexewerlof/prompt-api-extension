import { BUILTIN_AGENTS_DIR } from '../../../../core/fs/locations'
import { FS_GROUP } from '../../../../core/fs/types'
import type { Mount } from '../../../types'

/**
 * `/usr/share/.agents` — the agents that ship with the build.
 *
 * One markdown file each, rendered from this folder. Settings links to an agent's file instead of
 * printing the paragraph a second time, so the document the model is given is the document the
 * user can open.
 *
 * The folder is `agents/` rather than `.agents/`: a dot directory is invisible in most editors and
 * file pickers, and the alias is stated once in `src/vfs/AGENTS.md`.
 */
export const builtInAgentsMount: Mount = {
	path: BUILTIN_AGENTS_DIR,
	kind: 'virtual',
	provider: 'agents',
	owner: 'user',
	group: FS_GROUP,
	mode: 0o555,
	denied: 'fail',
	note: 'Agents that ship with the build. Read-only; copy one to your own agents to change it.',
}
