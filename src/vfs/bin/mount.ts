import { isWritableMountPoint, MOUNT_DEVICE, MOUNTS, mountFlags, mountFstype } from '../mounts'
import { output, usageError } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'mount'

/**
 * `mount` — the tree's own table, in the shape `mount` prints on a real machine.
 *
 * This is the one place the model learns where anything lives: the mount points, whether it may
 * write there, and what each directory is for. A file could have said the same, but a file is a
 * path that has to be known before it can be read — and the dot-directories under `~` are hidden
 * from `ls`, so their full paths would only be discoverable by an accident. A command is one of
 * the few things the tool description already names, so it cannot be forgotten.
 *
 * The options report what `lm` may do (`rw`/`ro`), not the filesystem's own flags: a mount the
 * model cannot write is `ro` even though the user can. The root is not a row — it is the tree's
 * spine, and `ls /` shows what is inside it.
 */
export const mount: CommandEntry = {
	usage: USAGE,
	summary: 'list the mounts, who may write there, and what each directory holds',
	run: (argv) => {
		const [extra] = argv.slice(1)
		if (extra !== undefined) return usageError('mount', `takes no arguments (got '${extra}')`, USAGE)

		const lines = MOUNTS.map((entry) => {
			const options = [isWritableMountPoint(entry.path) ? 'rw' : 'ro', ...mountFlags(entry)]
			return `${MOUNT_DEVICE} on ${entry.path} type ${mountFstype(entry)} (${options.join(',')}) — ${entry.note}`
		})
		return output(lines.join('\n'))
	},
}
