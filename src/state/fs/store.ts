import type { Dent, FsRevision, Inode } from '../../core/fs/types'
import type { FsIdentity } from '../../core/fs/types'
import { backendFor, type BackendId } from './backends'

/**
 * The in-memory view of the tree, and the only writer.
 *
 * The dent tree is small — a heavy user is a couple of thousand rows, well under a megabyte —
 * and it is read on every listing and every path resolution, so it is loaded once and kept in
 * memory.
 *
 * The map is **one** tree even though two stores hold it: `/tmp` lives in `chrome.storage.session`
 * and everything else in the database, and a path has to resolve across that boundary. So the
 * split is a matter of *persistence*, not of lookup — a read never asks which store a row came
 * from, and `backendOf` below is the only thing that does, so a removal or a revision lands in
 * the store that holds the row instead of the one the caller happened to name.
 *
 * Writes are persisted before they are published, so a row a caller can see is already stored.
 * For the session backend that ordering is what makes a refused write reportable: nothing is
 * published until the area accepted it.
 *
 * With IndexedDB unavailable (private mode, the test environment) the maps are the whole store:
 * the tree still works for the life of the page, which is what the browser harness needs.
 */

/** Keep only the newest few writes per inode: this is undo history, not an archive. */
const MAX_REVISIONS = 20

const inodes = new Map<string, Inode>()
const dents = new Map<string, Dent>()
/** Which store holds each row. Absent means `db`, which is what almost everything is. */
const inodeBackend = new Map<string, BackendId>()
const dentBackend = new Map<string, BackendId>()
let loading: Promise<void> | null = null
let chain: Promise<unknown> = Promise.resolve()

export function dentKey(parent: string, name: string): string {
	return `${parent}\u0000${name}`
}

async function load(): Promise<void> {
	const [fromDb, fromSession] = await Promise.all([backendFor('db').load(), backendFor('session').load()])
	for (const [backend, rows] of [
		['db', fromDb],
		['session', fromSession],
	] as const) {
		for (const inode of rows.inodes) {
			inodes.set(inode.id, inode)
			if (backend !== 'db') inodeBackend.set(inode.id, backend)
		}
		for (const dent of rows.dents) {
			dents.set(dentKey(dent.parent, dent.name), dent)
			if (backend !== 'db') dentBackend.set(dentKey(dent.parent, dent.name), backend)
		}
	}
}

/**
 * The store that holds an inode, or `db` for one nothing has written yet.
 *
 * A file created in `/tmp` has no provenance until `putInode` publishes it, which is why the two
 * callers that run *before* that write — `appendRevision` on a first save — pass the mount's own
 * backend instead of relying on this.
 */
function backendOfInode(id: string): BackendId {
	return inodeBackend.get(id) ?? 'db'
}

function backendOfDent(parent: string, name: string): BackendId {
	return dentBackend.get(dentKey(parent, name)) ?? 'db'
}

export async function ensureLoaded(): Promise<void> {
	loading ??= load()
	return loading
}

/**
 * Re-read the tree from both stores.
 *
 * The dent tree is loaded once and kept in memory, which is what makes every listing cheap. A
 * second surface — the explorer, in another tab — writes through the same stores, so its tree is
 * a snapshot. `reload` is how that surface catches up without a page refresh.
 */
export async function reload(): Promise<void> {
	inodes.clear()
	dents.clear()
	loading = null
	await ensureLoaded()
}

/** Run one mutation at a time, so two tool calls in a turn cannot interleave. */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
	const run = chain.then(task, task)
	chain = run.catch(() => undefined)
	return run
}

export function getInode(id: string): Inode | undefined {
	return inodes.get(id)
}

export function getDent(parent: string, name: string): Dent | undefined {
	return dents.get(dentKey(parent, name))
}

export function childrenOf(parent: string): Dent[] {
	const found: Dent[] = []
	for (const dent of dents.values()) {
		if (dent.parent === parent) found.push(dent)
	}
	return found
}

/** How many names point at an inode: the `nlink` column, and how a shared file shows itself. */
export function dentCount(inodeId: string): number {
	let count = 0
	for (const dent of dents.values()) {
		if (dent.inode === inodeId) count += 1
	}
	return count
}

export function allInodes(): Inode[] {
	return [...inodes.values()]
}

export function allDents(): Dent[] {
	return [...dents.values()]
}

/** Used by tests, and by `initFilesystem` before it writes the standard tree. */
export function reset(): void {
	inodes.clear()
	dents.clear()
	inodeBackend.clear()
	dentBackend.clear()
	loading = null
	chain = Promise.resolve()
}

/**
 * End the browser session, as far as the tree is concerned: the scratch mount is emptied.
 *
 * Deliberately not part of `reset()`. A boot no longer clears `/tmp`, so a test that wants a
 * clean scratchpad has to say so — and `reset()` alone is what a reopened panel does, which must
 * keep the file a chat just wrote.
 */
export function resetSession(): Promise<void> {
	return enqueue(async () => {
		await backendFor('session').clear?.()
		for (const [id, backend] of inodeBackend) {
			if (backend !== 'session') continue
			inodes.delete(id)
			inodeBackend.delete(id)
		}
		for (const [key, backend] of dentBackend) {
			if (backend !== 'session') continue
			dents.delete(key)
			dentBackend.delete(key)
		}
	})
}

/**
 * Store one inode, then publish it.
 *
 * `backend` is the mount's own — never the row's — because this is the call that *decides* where
 * a new row lives. A session write that the area refuses throws here and nothing is published,
 * so a caller that sees the file can always read it back.
 */
export function putInode(inode: Inode, backend: BackendId = 'db'): Promise<void> {
	return enqueue(async () => {
		await backendFor(backend).putInode(inode)
		if (backend === 'db') inodeBackend.delete(inode.id)
		else inodeBackend.set(inode.id, backend)
		inodes.set(inode.id, inode)
	})
}

export function putDent(dent: Dent, backend: BackendId = 'db'): Promise<void> {
	return enqueue(async () => {
		await backendFor(backend).putDent(dent)
		const key = dentKey(dent.parent, dent.name)
		if (backend === 'db') dentBackend.delete(key)
		else dentBackend.set(key, backend)
		dents.set(key, dent)
	})
}

export function removeDent(parent: string, name: string): Promise<void> {
	return enqueue(async () => {
		await backendFor(backendOfDent(parent, name)).removeDent(parent, name)
		dents.delete(dentKey(parent, name))
		dentBackend.delete(dentKey(parent, name))
	})
}

export function removeInode(id: string): Promise<void> {
	return enqueue(async () => {
		await backendFor(backendOfInode(id)).removeInode(id)
		inodes.delete(id)
		inodeBackend.delete(id)
	})
}

/**
 * Record one write, keeping the newest `MAX_REVISIONS`.
 *
 * Called before the inode row is published, so a caller that reads the file back can always
 * find the revision it just wrote — which is why a first write passes the mount's backend: there
 * is no provenance yet to route by. A scratch file keeps no history at all; the session backend
 * answers this by doing nothing.
 */
export function appendRevision(
	inodeId: string,
	text: string,
	by: FsIdentity,
	revision: number,
	backend: BackendId = 'db',
): Promise<void> {
	const row: FsRevision = { inode: inodeId, revision, text, size: text.length, at: Date.now(), by }
	const where = inodeBackend.get(inodeId) ?? backend
	return enqueue(() => backendFor(where).appendRevision(row, MAX_REVISIONS))
}
