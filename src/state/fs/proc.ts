import type { ProviderEntry } from '../../core/fs/types'
import { renderCpuinfo } from '../../vfs/proc/cpuinfo'
import { renderVersion } from '../../vfs/proc/version'
import { filesystemContext } from './context'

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
 * Each file says which moment it describes: `cpuinfo` the browser session, `version` the build.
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
			{ name: 'version', kind: 'file', text: renderVersion(context.versions), mode: 0o440, at: installedAt },
		]
	}
	return []
}
