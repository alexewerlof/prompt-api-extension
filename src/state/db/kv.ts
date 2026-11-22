import type { AppSettings } from '../../core/types'
import { APP_ROW, panelDatabase } from './open'

/**
 * The settings document, and the small keyed values beside it.
 *
 * Settings used to live in `chrome.storage.local`, which meant the app had two stores and a
 * projection could not see either. It is a row here now — one document, because that is what it
 * is to every reader — and the whole document is rewritten on a change, exactly as before.
 *
 * With IndexedDB unavailable (jsdom, private mode) each falls back to a module map. Nothing is
 * lost in a real browser, and a test that only needs the store to behave gets the behaviour
 * without a database.
 */

const settingsMemory = new Map<string, AppSettings>()
const metaMemory = new Map<string, unknown>()

/**
 * The seam the e2e harness uses, and the only test-only hook in the app.
 *
 * Scenario config used to be seeded into `chrome.storage.local`, which the harness supplied.
 * Settings is a row now, so a scenario that wants it has to get it into the database before the
 * first read, and has to observe writes to assert on them. Both are one global the *harness*
 * defines; nothing here knows what a scenario is, and with no harness present (`undefined`) every
 * branch is inert.
 */
interface HarnessBridge {
	/** Values to use when the database has no row yet: the scenario's own seed. */
	seed?: { settings?: unknown }
	/** Called after every write, so the harness can answer `currentSettings()` synchronously. */
	remember?: (store: 'settings', value: unknown) => void
}

function harness(): HarnessBridge | undefined {
	return (globalThis as { __LB_AI_TEST__?: HarnessBridge }).__LB_AI_TEST__
}

export async function readSettingsDocument(): Promise<unknown> {
	// What this document already knows, in order of how much it can be trusted: the row, then the
	// value a write in this document left behind, then the harness's seed. A read that *fails*
	// falls back to these too — never to `undefined`, because that normalises to the defaults and
	// the panel then tells the user to add a provider they already have.
	const fallback = settingsMemory.get(APP_ROW) ?? harness()?.seed?.settings
	const db = panelDatabase()
	if (!db) return fallback
	try {
		return (await (await db).get('settings', APP_ROW)) ?? fallback
	} catch (error) {
		console.warn('[lbai] could not read the settings document:', error)
		return fallback
	}
}

export async function writeSettingsDocument(settings: AppSettings): Promise<void> {
	settingsMemory.set(APP_ROW, settings)
	harness()?.remember?.('settings', settings)
	const db = panelDatabase()
	if (!db) return
	try {
		await (await db).put('settings', settings, APP_ROW)
	} catch (error) {
		// The store keeps the value in memory so the panel stays usable, but a write that never
		// reached the database is not a detail: it is why a provider can look saved and then be
		// missing on the next open. Say so rather than swallowing it.
		console.warn('[lbai] could not store the settings document:', error)
	}
}

export async function readMeta<T>(key: string): Promise<T | undefined> {
	const db = panelDatabase()
	if (!db) return metaMemory.get(key) as T | undefined
	try {
		return (await (await db).get('meta', key)) as T | undefined
	} catch {
		return undefined
	}
}

export async function writeMeta(key: string, value: unknown): Promise<void> {
	metaMemory.set(key, value)
	const db = panelDatabase()
	if (!db) return
	try {
		await (await db).put('meta', value, key)
	} catch {
		// ignore
	}
}

export async function removeMeta(key: string): Promise<void> {
	metaMemory.delete(key)
	const db = panelDatabase()
	if (!db) return
	try {
		await (await db).delete('meta', key)
	} catch {
		// ignore
	}
}

/** What a `changeMeta` callback asks for: leave the row, delete it, or write this. */
export type MetaWrite<T> = { kind: 'none' } | { kind: 'delete' } | { kind: 'set'; value: T }

/**
 * Read, decide and write one `meta` value **in a single transaction**.
 *
 * This is the one place a check-then-act is safe across windows: IndexedDB serialises readwrite
 * transactions for a whole profile, so two documents cannot both read "the row is free" and both
 * write. `allocateChatId` relies on the same property for chat numbers, and the chat claim relies
 * on it for the same reason — a lease that two windows can take at once is not a lease.
 *
 * `update` must be **synchronous**. It runs between the read and the write of one transaction, and
 * an `await` inside it would yield to the event loop, let the transaction commit, and turn the
 * whole thing back into two separate operations.
 */
export async function changeMeta<T>(
	key: string,
	update: (current: T | undefined) => MetaWrite<T>,
): Promise<{ changed: boolean; value: T | undefined }> {
	const db = panelDatabase()
	if (!db) {
		const current = metaMemory.get(key) as T | undefined
		const write = update(current)
		if (write.kind === 'delete') metaMemory.delete(key)
		else if (write.kind === 'set') metaMemory.set(key, write.value)
		return { changed: write.kind !== 'none', value: metaMemory.get(key) as T | undefined }
	}
	try {
		const tx = (await db).transaction('meta', 'readwrite')
		const store = tx.objectStore('meta')
		const current = (await store.get(key)) as T | undefined
		const write = update(current)
		if (write.kind === 'delete') await store.delete(key)
		else if (write.kind === 'set') await store.put(write.value, key)
		const value = write.kind === 'set' ? write.value : write.kind === 'delete' ? undefined : current
		await tx.done
		return { changed: write.kind !== 'none', value }
	} catch (error) {
		// A failed transaction changes nothing, so the caller's answer is "you did not get it".
		console.warn('[lbai] could not change a stored value:', error)
		return { changed: false, value: undefined }
	}
}
