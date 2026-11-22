import { BIN_DIR } from '../../core/fs/locations'
import { FS_GROUP } from '../../core/fs/types'
import type { Mount } from '../types'

/**
 * `/bin` — the shell's commands.
 *
 * A command is a file the shell itself runs, not the program on disk, so the mount is rendered:
 * `executables.ts` produces one entry per registry row, and the registry is the only list. The
 * mount being rendered is what refuses a write, rather than a mode the model could be granted.
 */
export const binMount: Mount = {
	path: BIN_DIR,
	kind: 'virtual',
	provider: 'commands',
	owner: 'user',
	group: FS_GROUP,
	// `drwxr-xr-x` and `-rwxr-xr-x` on the files: the shell's commands exist to be read and run,
	// and nothing in the system writes them. The mode is what `ls -l` should say, which is why it
	// is not the 0750 the user's own directories carry.
	mode: 0o755,
	denied: 'fail',
	note: 'The shell commands you can run. One file per command.',
}
