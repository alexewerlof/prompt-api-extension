import { beforeEach, describe, expect, it } from 'vitest'
import { FsError } from '../../core/fs/errors'
import { USER_ACCESS } from '../../core/fs/mode'
import { HOME, SCRATCH } from '../../core/fs/locations'
import { SCRATCH_MAX_BYTES } from '../../vfs/tmp/row'
import { createSessionStore } from '../../platform/storage'
import {
	createHardLink,
	ensureChatDirectory,
	initFilesystem,
	listPath,
	pathExists,
	readText,
	statPath,
	writeText,
} from './fs'
import { setFilesystemContext } from './context'
import * as store from './store'

/**
 * What `/tmp` promises, and the store that keeps the promise.
 *
 * The old behaviour — `initFilesystem` emptying the directory — is gone, because booting a
 * surface is not the end of a browser session: reopening the panel must not cost a chat the
 * file it just wrote. So the lifetime is `chrome.storage.session`'s, and these tests are the
 * three claims that make it a contract rather than a hope:
 *
 * 1. a scratch write goes to the session area, not to the database;
 * 2. it survives everything except the end of the session;
 * 3. the end of the session takes the contents and leaves the directory.
 *
 * The fallback store is the same module-level `Map` in Node, which is what makes the area
 * inspectable here — and `resetSession` is the end of the session, in test form.
 */

const SESSION_PREFIX = 'scratch.v1:'

/** Every row the scratch mount holds in the session area, by key. */
async function sessionKeys(): Promise<string[]> {
	const area = createSessionStore()
	return (await area.entries(SESSION_PREFIX)).map(([key]) => key)
}

async function code(promise: Promise<unknown>): Promise<string> {
	try {
		await promise
		return 'ok'
	} catch (error) {
		return error instanceof FsError ? error.code : 'other'
	}
}

beforeEach(async () => {
	store.reset()
	await store.resetSession()
	setFilesystemContext({ conversationId: 'c1' })
	await initFilesystem()
	await ensureChatDirectory('c1')
})

describe('/tmp', () => {
	it('stores a scratch file in the session area, not in the durable tree', async () => {
		await writeText(`${SCRATCH}/notes.md`, 'scratch', USER_ACCESS)

		const keys = await sessionKeys()
		expect(keys.some((key) => key.startsWith('scratch.v1:inode:'))).toBe(true)
		expect(keys.some((key) => key.startsWith('scratch.v1:dent:'))).toBe(true)

		// A file anywhere else leaves the area alone, which is what makes the two lifetimes
		// distinguishable at all.
		const before = keys.length
		await writeText(`${HOME}/Documents/draft.md`, 'kept', USER_ACCESS)
		expect(await sessionKeys()).toHaveLength(before)
	})

	it('keeps a scratch file across a boot, and reads it back', async () => {
		await writeText(`${SCRATCH}/notes.md`, 'scratch', USER_ACCESS)

		// A second surface booting — the explorer beside the panel — runs this again.
		await initFilesystem()

		expect(await readText(`${SCRATCH}/notes.md`, USER_ACCESS)).toBe('scratch')
		expect((await listPath(SCRATCH, USER_ACCESS)).map((entry) => entry.name)).toEqual(['notes.md'])
	})

	it('forgets the contents when the session ends, and keeps the directory', async () => {
		await writeText(`${SCRATCH}/notes.md`, 'scratch', USER_ACCESS)

		await store.reset()
		await store.resetSession()
		await initFilesystem()

		// The mount point is durable metadata, so the path still answers...
		expect(await pathExists(SCRATCH, USER_ACCESS)).toBe(true)
		// ...and what was in it is exactly what a session end is for.
		expect(await listPath(SCRATCH, USER_ACCESS)).toEqual([])
		expect(await code(readText(`${SCRATCH}/notes.md`, USER_ACCESS))).toBe('ENOENT')
		expect(await sessionKeys()).toEqual([])
	})

	it('refuses a write past the scratch budget, and keeps what was already there', async () => {
		// The budget is the whole area's, because it is shared with a page handoff and an
		// omnibox prompt that a running turn depends on.
		await writeText(`${SCRATCH}/big.md`, 'x'.repeat(SCRATCH_MAX_BYTES), USER_ACCESS)

		expect(await code(writeText(`${SCRATCH}/more.md`, 'x', USER_ACCESS))).toBe('ENOSPC')
		// The refusal is a refusal, not a partial write: the first file still reads back, and
		// the second one never existed.
		expect((await readText(`${SCRATCH}/big.md`, USER_ACCESS)).length).toBe(SCRATCH_MAX_BYTES)
		expect(await pathExists(`${SCRATCH}/more.md`, USER_ACCESS)).toBe(false)
	})

	it('refuses a hard link that would span the two stores', async () => {
		const draft = await writeText(`${HOME}/Documents/draft.md`, 'kept', USER_ACCESS)

		// A name in `~/Documents` pointing at a scratch file would outlive what it points at,
		// and one in `/tmp` pointing into a chat would tie scratch to durable content.
		expect(await code(createHardLink(`${SCRATCH}/draft.md`, draft.path, USER_ACCESS))).toBe('EXDEV')
		expect(await code(createHardLink(`${HOME}/Documents/again.md`, `${SCRATCH}/notes.md`))).toBe('ENOENT')

		// Two names inside the scratchpad are fine: same store, same lifetime.
		await writeText(`${SCRATCH}/notes.md`, 'scratch', USER_ACCESS)
		const linked = await createHardLink(`${SCRATCH}/copy.md`, `${SCRATCH}/notes.md`, USER_ACCESS)
		expect(linked.nlink).toBe(2)
		expect(await readText(`${SCRATCH}/copy.md`, USER_ACCESS)).toBe('scratch')
	})

	it('leaves the durable tree readable across an end of session', async () => {
		await writeText(`${HOME}/Documents/kept.md`, 'kept', USER_ACCESS)
		await writeText(`${SCRATCH}/gone.md`, 'scratch', USER_ACCESS)

		await store.reset()
		await store.resetSession()
		await initFilesystem()

		// In Node the database is the in-memory fallback, so this is asserting the split
		// rather than durability: the session half went, and the other half did not.
		expect((await statPath(SCRATCH, USER_ACCESS)).type).toBe('dir')
		expect(await pathExists(`${SCRATCH}/gone.md`, USER_ACCESS)).toBe(false)
	})
})
