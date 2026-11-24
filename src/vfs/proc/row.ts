import { FS_GROUP } from '../../core/fs/types'
import type { Mount } from '../types'

/**
 * `/proc` — what the browser already reports.
 *
 * `version` and `cpuinfo`: facts available to any page, every file rendered on read so nothing is
 * stored. It names its own filesystem the way the kernel's entries do, because it is the one mount
 * whose contents are a live reading rather than a document.
 */
export const procMount: Mount = {
	path: '/proc',
	kind: 'real',
	provider: 'runtime',
	owner: 'user',
	group: FS_GROUP,
	mode: 0o550,
	denied: 'fail',
	note: 'Live browser state: version, cpuinfo. Gone when the browser closes.',
	fstype: 'proc',
}
