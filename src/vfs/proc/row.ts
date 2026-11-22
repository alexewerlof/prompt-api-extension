import { FS_GROUP } from '../../core/fs/types'
import type { Mount } from '../types'

/**
 * `/proc` — what the browser already reports.
 *
 * `tabs/<id>.json`, `version` and `cpuinfo`: metadata only, all of it either in the `tabs`
 * permission or available to any page, and every file rendered on read so nothing is stored. It
 * names its own filesystem the way the kernel's entries do, because it is the one mount whose
 * contents are a live reading rather than a document.
 */
export const procMount: Mount = {
	path: '/proc',
	kind: 'real',
	provider: 'runtime',
	owner: 'user',
	group: FS_GROUP,
	mode: 0o550,
	denied: 'fail',
	note: 'Live browser state: tabs, version, cpuinfo. Gone when the browser closes.',
	fstype: 'proc',
}
