import { FS_GROUP } from '../../core/fs/types'
import type { Mount } from '../types'

/**
 * `/etc` — who the accounts and groups in the mode column are.
 *
 * The files (`passwd`, `group`) are rendered by `accounts.ts` from the account table. They grant
 * nothing: the modes do, and these two files are the answer to "who else can reach this" that the
 * owner column alone cannot give.
 */
export const etcMount: Mount = {
	path: '/etc',
	kind: 'virtual',
	provider: 'accounts',
	owner: 'user',
	group: FS_GROUP,
	mode: 0o550,
	denied: 'fail',
	note: 'Who the accounts and groups in the mode column are.',
}
