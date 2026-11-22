import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Dent, FsRevision, Inode } from '../../core/fs/types'
import type { ChatEventRow, ChatHeader } from '../../core/log/events'
import type { AppSettings, PageSnapshot, QueuedPrompt } from '../../core/types'
import type { RunRow } from './runs'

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
 * There is **no migration**, and that means less than it used to. A schema change is normally
 * *additive*, and an additive change keeps every row: a new store is created beside the old ones,
 * so the providers, chats and captures a user already has survive it. Raising `RESET_BELOW` is the
 * deliberate act of declaring a change breaking, and only a database below it is discarded and
 * rebuilt — because a store whose shape changed holds rows this build cannot read, and rebuilding
 * costs one function instead of permanent compatibility branches.
 *
 * The blanket version of that rule ("any version bump rebuilds everything") was expensive in the
 * way that matters: adding the `runs` store in version 12 deleted a user's configured provider,
 * who saw it as data the extension had lost.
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
	/**
	 * The state of a run, keyed by the conversation it belongs to.
	 *
	 * A run is the one thing a panel holds that a reload used to forget: which answer was
	 * streaming, and whether it stopped at a bound and is waiting for the user. The rest of a
	 * run is already in the log — this is the small fact the log cannot express, because "the
	 * model is still working" and "the model asked for more budget" are not lines yet.
	 */
	runs: {
		key: string
		value: RunRow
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
 * keep an app-shaped `~/.config/local-browser-ai` beside the system's `~/.config`. Version 12
 * adds the `runs` store: a reload used to forget that an answer was still streaming or that it
 * had stopped at a bound and was waiting for the user.
 */
const DB_VERSION = 12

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

/**
 * The part of an upgrade transaction this module uses.
 *
 * Narrow on purpose: the decision that matters — whether the user's rows are thrown away — can
 * then be tested without an IndexedDB implementation, which the unit suite does not have.
 */
export interface SchemaHost {
	readonly objectStoreNames: ArrayLike<string> & { contains(name: string): boolean }
	createObjectStore(
		name: string,
		options?: { keyPath?: string | string[] },
	): {
		createIndex(name: string, keyPath: string): unknown
	}
	deleteObjectStore(name: string): void
}

/**
 * The stores above, created in one place so there is no second list to keep true.
 *
 * Idempotent on purpose: it is run on a brand-new database and on one that is merely gaining a
 * store, and in the second case everything it is asked to create already exists.
 */
function createSchema(db: SchemaHost): void {
	if (!db.objectStoreNames.contains('chats')) {
		const chats = db.createObjectStore('chats', { keyPath: 'id' })
		chats.createIndex('by-updated', 'updatedAt')
	}
	if (!db.objectStoreNames.contains('events')) {
		const events = db.createObjectStore('events', { keyPath: ['conversationId', 'seq'] })
		events.createIndex('by-conversation', 'conversationId')
	}
	if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings')
	if (!db.objectStoreNames.contains('queues')) db.createObjectStore('queues')
	if (!db.objectStoreNames.contains('runs')) db.createObjectStore('runs')
	if (!db.objectStoreNames.contains('pages')) {
		const pages = db.createObjectStore('pages', { keyPath: 'id' })
		pages.createIndex('by-conversation', 'conversationId')
	}
	if (!db.objectStoreNames.contains('inodes')) {
		const inodes = db.createObjectStore('inodes', { keyPath: 'id' })
		inodes.createIndex('by-updated', 'updatedAt')
	}
	if (!db.objectStoreNames.contains('dents')) {
		const dents = db.createObjectStore('dents', { keyPath: ['parent', 'name'] })
		dents.createIndex('by-inode', 'inode')
	}
	if (!db.objectStoreNames.contains('revisions')) {
		const revisions = db.createObjectStore('revisions', { keyPath: ['inode', 'revision'] })
		revisions.createIndex('by-inode', 'inode')
	}
	if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
}

/**
 * The lowest database version that can be kept as it is.
 *
 * A schema change is normally **additive** — a new store or a new index — and is created beside
 * what is already there, so the user's providers, chats and captures survive it. Raising this
 * constant is the deliberate act of declaring a change *breaking*, and then every database below
 * it is thrown away and rebuilt, which is the only thing the old "no migration" rule ever was.
 *
 * It exists because the blanket rule was wrong in the most expensive way: adding the `runs` store
 * in version 12 rebuilt the database and deleted every saved provider, which the user then saw as
 * "the provider I configured is gone". Version 12 is additive, so `RESET_BELOW` stays at 1 — only
 * an empty (version 0) database is rebuilt, and rebuilding it is a no-op.
 */
const RESET_BELOW = 1

/**
 * Bring an existing database up to this build's schema.
 *
 * The only destructive branch is the one below `RESET_BELOW`, and it exists so a breaking change
 * has somewhere to say so. Everything else is `createSchema`, which adds what is missing and
 * touches nothing it finds.
 */
export function applyUpgrade(db: SchemaHost, oldVersion: number): void {
	if (oldVersion > 0 && oldVersion < RESET_BELOW) {
		for (const name of Array.from(db.objectStoreNames)) db.deleteObjectStore(name)
	}
	createSchema(db)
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
		upgrade(db, oldVersion) {
			applyUpgrade(db, oldVersion)
		},
		/**
		 * Another surface still holds the old version open, so this open is waiting for it.
		 *
		 * Worth a line, because the alternative is an open that never settles: every read falls back
		 * to defaults and every write is silently kept in memory, which reads to the user as "my
		 * provider was not saved" with nothing anywhere saying why.
		 */
		blocked() {
			console.warn('[lbai] the database is waiting for another surface to close it')
		},
		/**
		 * A newer build is opening the database. Let go of this connection so it can, and forget the
		 * handle: a closed connection would fail every later read and write, so the next call opens
		 * again — at the new version, with the schema the newer build created.
		 */
		blocking() {
			const current = databasePromise
			databasePromise = null
			void current?.then((db) => db.close()).catch(() => undefined)
		},
		terminated() {
			databasePromise = null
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
