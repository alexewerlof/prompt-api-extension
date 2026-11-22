import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Dent, FsRevision, Inode } from '../../core/fs/types'
import type { ChatEventRow, ChatHeader } from '../../core/log/events'
import type { AppSettings, PageSnapshot, QueuedPrompt } from '../../core/types'

/**
 * The one database.
 *
 * Everything this app persists lives here: the chats and their append-only logs, the pages a
 * chat holds, the queues, the settings, the memory, and the stored filesystem. There is no
 * second store for any of it, which is what lets a projection — the transcript, the history
 * drawer, `/var/chats` in the explorer — be derived rather than copied.
 *
 * `chrome.storage.session` is deliberately *not* here. It holds messages that are meaningful
 * for minutes — a tab queued for the panel that is about to open, an omnibox prompt, a tab
 * group id — and their whole contract is that they do not outlive the browser.
 *
 * There is **no migration**. Nothing has shipped, so a database written by an earlier build is
 * discarded and rebuilt rather than upgraded: one schema, no compatibility branches, and no
 * code that has to stay correct about a shape nothing can produce any more.
 */

interface PanelDatabase extends DBSchema {
	/** One header per chat: the log's own index, maintained in the same transaction as a write. */
	chats: {
		key: string
		value: ChatHeader
		indexes: { 'by-updated': number }
	}
	/** The append-only log itself, keyed by chat and position. */
	events: {
		key: [string, number]
		value: ChatEventRow
		indexes: { 'by-conversation': string }
	}
	/** The whole settings document. One row. */
	settings: {
		key: string
		value: AppSettings
	}
	/** Pending prompts, keyed by the conversation they belong to. */
	queues: {
		key: string
		value: QueuedPrompt[]
	}
	/** Page snapshots, keyed by their id. */
	pages: {
		key: string
		value: PageSnapshot
		indexes: { 'by-conversation': string }
	}
	/** File content and permissions, keyed by inode id. */
	inodes: {
		key: string
		value: Inode
		indexes: { 'by-updated': number }
	}
	/** Names, keyed by the directory's inode id plus the entry name. */
	dents: {
		key: [string, string]
		value: Dent
		indexes: { 'by-inode': string }
	}
	/** Every write to every inode, append-only. */
	revisions: {
		key: [string, number]
		value: FsRevision
		indexes: { 'by-inode': string }
	}
	/** Small keyed values: the remembered chat, the install stamp. */
	meta: {
		key: string
		value: unknown
	}
}

/**
 * The schema version.
 *
 * It only ever moves *up*, because a browser refuses to open a database at a lower version than
 * it holds. A profile from an earlier build is recognised by a lower `oldVersion` and rebuilt.
 *
 * Version 9 is the first that keeps `/tmp` somewhere else: scratch rows written to `inodes` and
 * `dents` by an earlier build are exactly what this rebuild drops, which is why moving the
 * mount needed no pruning code. Version 10 drops the `memory` store, which held every saved
 * note as one document; notes are files in `~/memory` now. Version 11 rebuilds the tree without
 * the `local-browser-ai` segments in its XDG paths, so a profile from an earlier build does not
 * keep an app-shaped `~/.config/local-browser-ai` beside the system's `~/.config`.
 */
const DB_VERSION = 11

/** The row id of the settings document: there is exactly one. */
export const APP_ROW = 'app'

/**
 * The database's name.
 *
 * The e2e harness gives each scenario its own database, so a scenario that seeds settings
 * starts clean even though the profile (and every other IndexedDB) is shared with the ones
 * that ran before it. Nothing but the harness ever sets this.
 */
function databaseName(): string {
	const test = (globalThis as { __LB_AI_TEST__?: { dbName?: string } }).__LB_AI_TEST__
	return test?.dbName || 'local-browser-ai'
}

let databasePromise: Promise<IDBPDatabase<PanelDatabase>> | null = null

/** The stores above, created in one place so there is no second list to keep true. */
function createSchema(db: IDBPDatabase<PanelDatabase>): void {
	const chats = db.createObjectStore('chats', { keyPath: 'id' })
	chats.createIndex('by-updated', 'updatedAt')
	const events = db.createObjectStore('events', { keyPath: ['conversationId', 'seq'] })
	events.createIndex('by-conversation', 'conversationId')
	db.createObjectStore('settings')
	db.createObjectStore('queues')
	const pages = db.createObjectStore('pages', { keyPath: 'id' })
	pages.createIndex('by-conversation', 'conversationId')
	const inodes = db.createObjectStore('inodes', { keyPath: 'id' })
	inodes.createIndex('by-updated', 'updatedAt')
	const dents = db.createObjectStore('dents', { keyPath: ['parent', 'name'] })
	dents.createIndex('by-inode', 'inode')
	const revisions = db.createObjectStore('revisions', { keyPath: ['inode', 'revision'] })
	revisions.createIndex('by-inode', 'inode')
	db.createObjectStore('meta')
}

/**
 * The shared handle.
 *
 * The filesystem's stores and the chat log both go through this one promise: opening the same
 * database twice with different upgrade functions is a race, and one of the two would win with
 * the wrong schema.
 */
export function panelDatabase(): Promise<IDBPDatabase<PanelDatabase>> | null {
	if (typeof indexedDB === 'undefined') return null
	databasePromise ??= openDB<PanelDatabase>(databaseName(), DB_VERSION, {
		upgrade(db) {
			// No migration: an older database is thrown away and rebuilt. Nothing has shipped, so
			// there is no data to keep, and this is the whole of the compatibility story.
			for (const name of Array.from(db.objectStoreNames)) db.deleteObjectStore(name)
			createSchema(db)
		},
	})
	return databasePromise
}

/** The handle, for a caller that cannot proceed without it. Throws in a page without IndexedDB. */
export async function openDatabase(): Promise<IDBPDatabase<PanelDatabase>> {
	const handle = panelDatabase()
	if (!handle) throw new Error('IndexedDB is unavailable in this context.')
	return handle
}

/** Used by tests: forget the open handle so the next call opens a fresh database. */
export function resetDatabaseHandle(): void {
	databasePromise = null
}

export type { PanelDatabase }
