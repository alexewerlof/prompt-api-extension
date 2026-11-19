import type { Dent, FsRevision, Inode } from '../../core/fs/types'
import type { FsIdentity } from '../../core/fs/types'
import { panelDatabase } from '../database'

/**
 * The in-memory view of the tree, and the only writer.
 *
 * The dent tree is small — a heavy user is a couple of thousand rows, well under a megabyte —
 * and it is read on every listing and every path resolution, so it is loaded once and kept in
 * memory. Only file *content* touches IndexedDB. Writes go through one chain and are persisted
 * before they are published, so a row a caller can see is already durable.
 *
 * With IndexedDB unavailable (private mode, the test environment) the maps are the whole store:
 * the tree still works for the life of the page, which is what the browser harness needs.
 */

/** Keep only the newest few writes per inode: this is undo history, not an archive. */
const MAX_REVISIONS = 20

const inodes = new Map<string, Inode>()
const dents = new Map<string, Dent>()
let loading: Promise<void> | null = null
let chain: Promise<unknown> = Promise.resolve()

export function dentKey(parent: string, name: string): string {
	return `${parent}\u0000${name}`
}

async function load(): Promise<void> {
	const db = panelDatabase()
	if (!db) return
	try {
		const handle = await db
		const [rows, names] = await Promise.all([handle.getAll('inodes'), handle.getAll('dents')])
		for (const inode of rows) inodes.set(inode.id, inode)
		for (const dent of names) dents.set(dentKey(dent.parent, dent.name), dent)
	} catch {
		// A database that cannot be read leaves the tree empty rather than crashing the panel;
		// the next boot retries, and nothing is deleted by a failed read.
	}
}

export async function ensureLoaded(): Promise<void> {
	loading ??= load()
	return loading
}

/**
 * Re-read the tree from the database.
 *
 * The dent tree is loaded once and kept in memory, which is what makes every listing cheap. A
 * second surface — the explorer, in another tab — writes through the same database, so its
 * tree is a snapshot. `reload` is how that surface catches up without a page refresh.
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
	loading = null
	chain = Promise.resolve()
}

export function putInode(inode: Inode): Promise<void> {
	return enqueue(async () => {
		const db = panelDatabase()
		if (db) {
			try {
				await (await db).put('inodes', inode)
			} catch {
				// A full or unavailable database must not break the tree in memory.
			}
		}
		inodes.set(inode.id, inode)
	})
}

export function putDent(dent: Dent): Promise<void> {
	return enqueue(async () => {
		const db = panelDatabase()
		if (db) {
			try {
				await (await db).put('dents', dent)
			} catch {
				// ignore, as above
			}
		}
		dents.set(dentKey(dent.parent, dent.name), dent)
	})
}

export function removeDent(parent: string, name: string): Promise<void> {
	return enqueue(async () => {
		const db = panelDatabase()
		if (db) {
			try {
				await (await db).delete('dents', [parent, name])
			} catch {
				// ignore
			}
		}
		dents.delete(dentKey(parent, name))
	})
}

export function removeInode(id: string): Promise<void> {
	return enqueue(async () => {
		const db = panelDatabase()
		if (db) {
			try {
				await (await db).delete('inodes', id)
			} catch {
				// ignore
			}
		}
		inodes.delete(id)
	})
}

/**
 * Record one write, keeping the newest `MAX_REVISIONS`.
 *
 * Called before the inode row is published, so a caller that reads the file back can always
 * find the revision it just wrote.
 */
export function appendRevision(inodeId: string, text: string, by: FsIdentity, revision: number): Promise<void> {
	const row: FsRevision = { inode: inodeId, revision, text, size: text.length, at: Date.now(), by }
	return enqueue(async () => {
		const db = panelDatabase()
		if (!db) return
		try {
			const handle = await db
			await handle.put('revisions', row)
			const keys = await handle.getAllKeysFromIndex('revisions', 'by-inode', inodeId)
			const excess = keys.slice(0, Math.max(0, keys.length - MAX_REVISIONS))
			await Promise.all(excess.map((key) => handle.delete('revisions', key)))
		} catch {
			// History is a convenience; losing a revision must never fail a write.
		}
	})
}
