import type { ProviderEntry } from '../../core/fs/types'
import type { MountProviderId } from '../../vfs/types'
import { commandEntries } from './bin'
import { chatEntries } from './chats'
import { accountsEntries } from './etc'
import { liveEntries } from './live'
import { pagesEntries } from './pages'
import { runtimeEntries } from './proc'
import { agentsEntries, skillsEntries, systemEntries } from './usr-share'

/**
 * Which module renders which mount.
 *
 * A provider is a *projection*, not a copy: `/etc/passwd` is read out of the account table on
 * every read, and a chat's transcript out of the conversation record. Nothing here is written
 * back, which is why these mounts can never drift from the thing they describe.
 *
 * Each mount's wiring lives in its own file — `./proc.ts` for `/proc`, `./chats.ts` for
 * `/var/chats` — because it reads that mount's rows and nothing else. The renderers themselves
 * live under `src/vfs/<mount>/`, which is the tree the model sees. This file is only the switch,
 * so `fs.ts` has one entry point and adding a mount touches one line.
 *
 * The settings document is deliberately not a projection: its textual form answered no question
 * the model is asked, and it was one more surface to keep truthful for no gain.
 */
export async function providerEntries(provider: MountProviderId, dir: string): Promise<ProviderEntry[]> {
	switch (provider) {
		case 'accounts':
			return accountsEntries(dir)
		case 'commands':
			return commandEntries(dir)
		case 'runtime':
			return runtimeEntries(dir)
		case 'chats':
			return chatEntries(dir)
		case 'pages':
			return pagesEntries(dir)
		case 'skills':
			return skillsEntries(dir)
		case 'agents':
			return agentsEntries(dir)
		case 'system':
			return systemEntries(dir)
		case 'live':
			return liveEntries(dir)
	}
}
