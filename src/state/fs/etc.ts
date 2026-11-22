import type { ProviderEntry } from '../../core/fs/types'
import { renderGroup, renderPasswd } from '../../vfs/etc/accounts'
import { filesystemContext } from './context'

/**
 * `/etc` — `passwd` and `group`, rendered from the account table.
 *
 * Two files rather than a directory of cards, because this is the standard way to say who an
 * owner name is and an SLM has read these two files a great many times. They are dated by the
 * build: the accounts ship with it, and no user action changes them.
 */
export function accountsEntries(dir: string): ProviderEntry[] {
	if (dir !== '/etc') return []
	const at = filesystemContext().installedAt ?? 0
	return [
		{ name: 'passwd', kind: 'file', text: renderPasswd(), mode: 0o444, at },
		{ name: 'group', kind: 'file', text: renderGroup(), mode: 0o444, at },
	]
}
