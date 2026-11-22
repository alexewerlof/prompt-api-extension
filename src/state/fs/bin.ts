import type { ProviderEntry } from '../../core/fs/types'
import { BIN_DIR } from '../../core/fs/locations'
import { executableFiles } from '../../vfs/bin/executables'
import { filesystemContext } from './context'

/**
 * `/bin`, rendered from the shell's registry — the same source the tool description is built from.
 *
 * Dated by the build, like `/etc/passwd`: a command ships with it, and nothing a user or the model
 * does changes one. Every file is the same mode, so `ls -l` reads like the listing it is modelled
 * on rather than a table of exceptions.
 */
export function commandEntries(dir: string): ProviderEntry[] {
	if (dir !== BIN_DIR) return []
	const at = filesystemContext().installedAt ?? 0
	return executableFiles().map((file) => ({ name: file.name, kind: 'file', text: file.text, mode: file.mode, at }))
}
