import type { AppSettings, MemoryDocument } from '../../core/types'
import { APP_ROW, panelDatabase } from './open'

/**
 * The two single-row documents, and the small keyed values beside them.
 *
 * Settings and memory used to live in `chrome.storage.local`, which meant the app had two
 * stores and a projection could not see either. They are rows here now — one document each,
 * because that is what they are to every reader — and the whole document is rewritten on a
 * change, exactly as before.
 *
 * With IndexedDB unavailable (jsdom, private mode) each falls back to a module map. Nothing is
 * lost in a real browser, and a test that only needs the store to behave gets the behaviour
 * without a database.
 */

const settingsMemory = new Map<string, AppSettings>()
const memoryMemory = new Map<string, MemoryDocument>()
const metaMemory = new Map<string, unknown>()

/**
 * The seam the e2e harness uses, and the only test-only hook in the app.
 *
 * Scenario config used to be seeded into `chrome.storage.local`, which the harness supplied.
 * Settings and memory are rows now, so a scenario that wants them has to get them into the
 * database before the first read, and has to observe writes to assert on them. Both are one
 * global the *harness* defines; nothing here knows what a scenario is, and with no harness
 * present (`undefined`) every branch is inert.
 */
interface HarnessBridge {
	/** Values to use when the database has no row yet: the scenario's own seed. */
	seed?: { settings?: unknown; memory?: unknown }
	/** Called after every write, so the harness can answer `currentSettings()` synchronously. */
	remember?: (store: 'settings' | 'memory', value: unknown) => void
}

function harness(): HarnessBridge | undefined {
	return (globalThis as { __LB_AI_TEST__?: HarnessBridge }).__LB_AI_TEST__
}

export async function readSettingsDocument(): Promise<unknown> {
	const db = panelDatabase()
	if (!db) return settingsMemory.get(APP_ROW) ?? harness()?.seed?.settings
	try {
		return (await (await db).get('settings', APP_ROW)) ?? harness()?.seed?.settings
	} catch {
		return undefined
	}
}

export async function writeSettingsDocument(settings: AppSettings): Promise<void> {
	settingsMemory.set(APP_ROW, settings)
	harness()?.remember?.('settings', settings)
	const db = panelDatabase()
	if (!db) return
	try {
		await (await db).put('settings', settings, APP_ROW)
	} catch {
		// A full or unavailable database must not break the panel: the store keeps the value
		// in memory, and the next write retries.
	}
}

export async function readMemoryDocument(): Promise<unknown> {
	const db = panelDatabase()
	if (!db) return memoryMemory.get(APP_ROW) ?? harness()?.seed?.memory
	try {
		return (await (await db).get('memory', APP_ROW)) ?? harness()?.seed?.memory
	} catch {
		return undefined
	}
}

/** Throws when the write fails, so a caller can report it to the model. */
export async function writeMemoryDocument(document: MemoryDocument): Promise<void> {
	memoryMemory.set(APP_ROW, document)
	harness()?.remember?.('memory', document)
	const db = panelDatabase()
	if (!db) return
	await (await db).put('memory', document, APP_ROW)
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
