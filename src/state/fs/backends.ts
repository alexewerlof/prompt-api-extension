import { FsError } from '../../core/fs/errors'
import type { StorageBackend } from '../../vfs/types'
import { SCRATCH_MAX_BYTES } from '../../vfs/tmp/row'
import type { Dent, FsRevision, Inode } from '../../core/fs/types'
import { createSessionStore } from '../../platform/storage'
import { panelDatabase } from '../database'

/**
 * Where a mount's rows actually live.
 *
 * The filesystem above this module is one tree: `stat`, `list`, `read` and the shell all walk
 * the same maps and never ask which store answered. This is the only file that knows, and it
 * knows it the way a kernel does — a mount names its filesystem, and the vnode does not care.
 *
 * Two implementations, because there are two useful lifetimes:
 *
 * - `db` is the one IndexedDB, which is how long a user expects their own data to last.
 * - `session` is `chrome.storage.session`, which the browser empties on restart and again on a
 *   reload or update of the extension. That is the whole of what "scratch" means, so `/tmp` has
 *   no clearing code at all — the store it was written to forgets it.
 *
 * A backend is a *persistence* seam, not a partitioning of the in-memory tree: `store.ts` keeps
 * one merged view and remembers which backend each row came from. That is what lets a path
 * resolve across the boundary (`/tmp/x` under a `/` that lives in the database) without every
 * read having to ask two maps which one holds the parent.
 */

export type BackendId = StorageBackend

/** Everything one mount's store has to answer, in the shapes the tree already uses. */
export interface FsBackend {
	readonly id: BackendId
	/** Every row this backend holds, for the store's one load. */
	load(): Promise<{ inodes: Inode[]; dents: Dent[] }>
	/** Throws `FsError` when the store refuses the row; the caller must not publish it then. */
	putInode(inode: Inode): Promise<void>
	putDent(dent: Dent): Promise<void>
	removeDent(parent: string, name: string): Promise<void>
	removeInode(id: string): Promise<void>
	/** Undo history. Optional, because scratch has none. */
	appendRevision(row: FsRevision, keep: number): Promise<void>
	/**
	 * Throw away everything this backend holds.
	 *
	 * Implemented only where that is a coherent thing to do — the session store, where ending the
	 * browser session is exactly this — and never by the database, whose contents are the user's.
	 * A test uses it to start a new browser; nothing in the product calls it.
	 */
	clear?(): Promise<void>
}

/* ------------------------------------------------------------------------ db */

/**
 * The durable tree, in the one database.
 *
 * Every failure here is swallowed, as it always has been: a full or unavailable database must
 * not break the tree in memory, and the next boot retries. That is the opposite of the session
 * backend below, where a refused write means the file will not be there and the caller has to
 * hear about it.
 */
export const dbBackend: FsBackend = {
	id: 'db',

	async load() {
		const db = panelDatabase()
		if (!db) return { inodes: [], dents: [] }
		try {
			const handle = await db
			const [inodes, dents] = await Promise.all([handle.getAll('inodes'), handle.getAll('dents')])
			return { inodes, dents }
		} catch {
			// A database that cannot be read leaves the tree empty rather than crashing the panel.
			return { inodes: [], dents: [] }
		}
	},

	async putInode(inode) {
		const db = panelDatabase()
		if (!db) return
		try {
			await (await db).put('inodes', inode)
		} catch {
			// ignore, as above
		}
	},

	async putDent(dent) {
		const db = panelDatabase()
		if (!db) return
		try {
			await (await db).put('dents', dent)
		} catch {
			// ignore
		}
	},

	async removeDent(parent, name) {
		const db = panelDatabase()
		if (!db) return
		try {
			await (await db).delete('dents', [parent, name])
		} catch {
			// ignore
		}
	},

	async removeInode(id) {
		const db = panelDatabase()
		if (!db) return
		try {
			await (await db).delete('inodes', id)
		} catch {
			// ignore
		}
	},

	async appendRevision(row, keep) {
		const db = panelDatabase()
		if (!db) return
		try {
			const handle = await db
			await handle.put('revisions', row)
			const keys = await handle.getAllKeysFromIndex('revisions', 'by-inode', row.inode)
			const excess = keys.slice(0, Math.max(0, keys.length - keep))
			await Promise.all(excess.map((key) => handle.delete('revisions', key)))
		} catch {
			// History is a convenience; losing a revision must never fail a write.
		}
	},
}

/* ------------------------------------------------------------------- session */

/**
 * One key per row, not one blob.
 *
 * The panel and the file explorer are two contexts with two in-memory trees over one area (the
 * area is shared because both are extension pages). Writing the whole tree on every change would
 * let whichever wrote last erase the other's file — a lost update no lock in this app can
 * prevent, since each context serialises only its own writes. One key per inode and per dent
 * makes every write a row of its own, so the two can only disagree about a row they both wrote.
 *
 * A dent's key is `<parent>/<name>`: a name is a basename and cannot contain a slash, so the pair
 * is unambiguous without escaping.
 */
const INODE_PREFIX = 'scratch.v1:inode:'
const DENT_PREFIX = 'scratch.v1:dent:'

function inodeKey(id: string): string {
	return `${INODE_PREFIX}${id}`
}

function dentKey(parent: string, name: string): string {
	return `${DENT_PREFIX}${parent}/${name}`
}

/** A shape this build can read, or `undefined`. The area can outlive a build that wrote it. */
function readInode(value: unknown): Inode | undefined {
	const row = value as Partial<Inode> | null
	if (!row || typeof row.id !== 'string') return undefined
	if (row.kind !== 'file' && row.kind !== 'dir') return undefined
	if (typeof row.mode !== 'number' || (row.owner !== 'user' && row.owner !== 'lm')) return undefined
	return row as Inode
}

function readDent(value: unknown): Dent | undefined {
	const row = value as Partial<Dent> | null
	if (!row || typeof row.parent !== 'string' || typeof row.name !== 'string') return undefined
	if (typeof row.inode !== 'string') return undefined
	if (row.type !== 'file' && row.type !== 'dir' && row.type !== 'symlink') return undefined
	return row as Dent
}

/**
 * What a refused `set` means.
 *
 * Chrome rejects an over-quota write atomically — it does not evict the page handoff or the
 * omnibox prompt to make room — so the failure is reported rather than hidden. A quota refusal
 * is `ENOSPC` because that is the sentence a model knows how to act on; anything else is `EIO`.
 */
function asWriteError(error: unknown): FsError {
	const message = error instanceof Error ? error.message : String(error)
	return /quota|bytes/i.test(message) ? new FsError('ENOSPC') : new FsError('EIO')
}

/**
 * The scratch tree, in `chrome.storage.session`.
 *
 * Two things it deliberately does not do: keep revisions (twenty copies of every write is undo
 * history for a directory that will not exist tomorrow, and it would spend the area twenty times
 * over) and swallow a refusal (a scratch write that silently vanished would be exactly the bug
 * this backend exists to fix).
 *
 * The byte guard is a best-effort early answer: it counts the text this context has loaded plus
 * what it is writing, which can be stale if another surface wrote meanwhile. Chrome's own quota
 * check is the authority, and both arrive as `ENOSPC`.
 */
function createSessionBackend(): FsBackend {
	const area = createSessionStore()
	/** Bytes of file text the area holds, and per inode so a rewrite is measured by its delta. */
	let used = 0
	const sizes = new Map<string, number>()

	async function write(key: string, value: unknown): Promise<void> {
		try {
			await area.set(key, value)
		} catch (error) {
			throw asWriteError(error)
		}
	}

	return {
		id: 'session',

		async load() {
			const [inodeRows, dentRows] = await Promise.all([area.entries(INODE_PREFIX), area.entries(DENT_PREFIX)])
			const inodes = inodeRows.flatMap(([, value]) => {
				const inode = readInode(value)
				return inode ? [inode] : []
			})
			const dents = dentRows.flatMap(([, value]) => {
				const dent = readDent(value)
				return dent ? [dent] : []
			})
			used = 0
			sizes.clear()
			for (const inode of inodes) {
				const size = inode.text?.length ?? 0
				sizes.set(inode.id, size)
				used += size
			}
			return { inodes, dents }
		},

		async putInode(inode) {
			const next = inode.text?.length ?? 0
			const before = sizes.get(inode.id) ?? 0
			// Measured as the change, not as the total: rewriting a file that is already there
			// must not count its old bytes twice and refuse a write that fits.
			if (used - before + next > SCRATCH_MAX_BYTES) throw new FsError('ENOSPC')
			await write(inodeKey(inode.id), inode)
			sizes.set(inode.id, next)
			used += next - before
		},

		async putDent(dent) {
			await write(dentKey(dent.parent, dent.name), dent)
		},

		async removeDent(parent, name) {
			try {
				await area.remove(dentKey(parent, name))
			} catch {
				// Removing a row that is already gone is not a failure.
			}
		},

		async removeInode(id) {
			try {
				await area.remove(inodeKey(id))
			} catch {
				// as above
			}
			used -= sizes.get(id) ?? 0
			sizes.delete(id)
		},

		async appendRevision() {
			// Scratch keeps no history: see the comment above.
		},

		async clear() {
			for (const prefix of [INODE_PREFIX, DENT_PREFIX]) {
				for (const [key] of await area.entries(prefix)) await area.remove(key)
			}
			used = 0
			sizes.clear()
		},
	}
}

export const sessionBackend: FsBackend = createSessionBackend()

/** The backend a mount names, by id. */
export function backendFor(id: BackendId): FsBackend {
	return id === 'session' ? sessionBackend : dbBackend
}
