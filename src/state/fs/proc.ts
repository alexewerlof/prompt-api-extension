import type { ProviderEntry } from '../../core/fs/types'
import { renderCpuinfo } from '../../vfs/proc/cpuinfo'
import { renderTab, tabFileName } from '../../vfs/proc/tabs'
import { renderVersion } from '../../vfs/proc/version'
import { filesystemContext } from './context'

/** The one directory `/proc` renders files in, beside `version` and `cpuinfo`. */
const TABS_DIR = '/proc/tabs'

/**
 * `/proc`: what the browser knows right now.
 *
 * Everything here is generated on read and nothing is stored, which is the contract real `/proc`
 * has — a path can stop existing between one call and the next, and no space is taken by any of
 * it. The names are the kernel's own, so a model that has read `/proc/cpuinfo` or `/proc/version`
 * on a Linux machine can read these without a manual.
 *
 * The mount table is **not** a file here: it is the `mount` command, which is one of the few
 * commands the model can run and therefore cannot be forgotten the way a rendered path can.
 *
 * A tab is dated by `lastAccessed` — its only write is an access — and each of the other two say
 * which moment they describe: `cpuinfo` the browser session, `version` the build.
 */
export function runtimeEntries(dir: string): ProviderEntry[] {
	const context = filesystemContext()
	const installedAt = context.installedAt ?? 0
	if (dir === '/proc') {
		return [
			{
				name: 'cpuinfo',
				kind: 'file',
				text: renderCpuinfo({
					hardwareConcurrency: context.hardwareConcurrency,
					platform: context.versions?.platform ?? 'unknown',
				}),
				mode: 0o440,
				at: context.startedAt ?? 0,
			},
			{ name: 'tabs', kind: 'dir' },
			{ name: 'version', kind: 'file', text: renderVersion(context.versions), mode: 0o440, at: installedAt },
		]
	}
	if (dir === TABS_DIR) {
		return (context.tabs ?? []).map((tab) => ({
			name: tabFileName(tab.id),
			kind: 'file' as const,
			text: renderTab(tab),
			mode: 0o440,
			at: tab.lastAccessed,
		}))
	}
	return []
}
