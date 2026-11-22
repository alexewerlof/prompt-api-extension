import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MOUNTS } from './mounts'
import { VFS_SOURCES } from './mapping'

/** This folder, wherever the test runner put the file. */
const here = dirname(fileURLToPath(import.meta.url))

/** Every provider id the table names, without a second hand-written list. */
const PROVIDERS = MOUNTS.flatMap((mount) => (mount.provider ? [mount.provider] : []))

describe('the source mirror', () => {
	it('names a folder for every provider the mount table can use', () => {
		for (const provider of PROVIDERS) expect(VFS_SOURCES[provider], provider).toBeTypeOf('string')
		// And the other direction: a mapping entry for a provider no mount names is a leftover.
		for (const provider of Object.keys(VFS_SOURCES)) expect(PROVIDERS, provider).toContain(provider)
	})

	it('has that folder on disk, so a path really is one search from its code', () => {
		for (const [provider, folder] of Object.entries(VFS_SOURCES)) {
			expect(existsSync(join(here, folder)), `${provider} → ${folder}`).toBe(true)
		}
	})
})
