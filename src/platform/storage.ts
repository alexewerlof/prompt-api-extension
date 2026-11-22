import { getChrome } from './chrome'

/**
 * Session-scoped key/value persistence.
 *
 * This is the *only* persistence the platform layer still offers. Everything durable — settings,
 * chats, pages, the filesystem — is in the one IndexedDB database (`state/db`), because
 * a projection has to be able to read all of it in one place.
 *
 * What is left here are facts whose whole meaning is a browser run: a tab queued for a panel
 * that is about to open, an omnibox prompt with a two-minute life, a tab group id — and, since a
 * mount table can name it, the rows of `/tmp`. Storing any of them durably would resurrect a tab
 * id (or a scratch file) from a browser that has closed, so `chrome.storage.session` — emptied
 * when the browser closes, reloads or updates — is exactly right.
 */
export interface KeyValueStore {
	get<T>(key: string, fallback: T): Promise<T>
	set(key: string, value: unknown): Promise<void>
	remove(key: string): Promise<void>
	/** Every entry whose key starts with `prefix`, as `[key, value]` pairs. */
	entries(prefix: string): Promise<Array<[string, unknown]>>
	/** Subscribe to changes of a single key. Returns an unsubscribe function. */
	watch(key: string, listener: (value: unknown) => void): () => void
}

class ChromeStore implements KeyValueStore {
	#areaName: 'local' | 'session'

	constructor(areaName: 'local' | 'session' = 'local') {
		this.#areaName = areaName
	}

	#area(): chrome.storage.StorageArea | undefined {
		return getChrome()?.storage?.[this.#areaName]
	}

	async get<T>(key: string, fallback: T): Promise<T> {
		const area = this.#area()
		if (!area) return fallback
		const result = await area.get(key)
		return key in result ? (result[key] as T) : fallback
	}

	async set(key: string, value: unknown): Promise<void> {
		const area = this.#area()
		if (!area) return
		await area.set({ [key]: value })
	}

	async remove(key: string): Promise<void> {
		const area = this.#area()
		if (!area) return
		await area.remove(key)
	}

	async entries(prefix: string): Promise<Array<[string, unknown]>> {
		const area = this.#area()
		if (!area) return []
		// `get()` with no keys is the area's whole contents: the session area is a handful of
		// small keys, so filtering them here costs less than paging `getKeys()` and reading each.
		const all = await area.get()
		return Object.entries(all).filter(([key]) => key.startsWith(prefix))
	}

	watch(key: string, listener: (value: unknown) => void): () => void {
		const chromeApi = getChrome()
		if (!chromeApi?.storage?.onChanged) return () => {}
		const areaName = this.#areaName
		const handler = (changes: Record<string, chrome.storage.StorageChange>, changedArea: string) => {
			if (changedArea !== areaName) return
			const change = changes[key]
			if (change) listener(change.newValue)
		}
		chromeApi.storage.onChanged.addListener(handler)
		return () => chromeApi.storage.onChanged.removeListener(handler)
	}
}

/**
 * The fallback, for a page with no `chrome.storage.session`.
 *
 * Deliberately a `Map` and not `localStorage`: the whole contract of the session area is that it
 * does not outlive the browser run, so a fallback that wrote to disk would make a scratch file
 * look durable in the web build while it vanished in the extension. One instance for the module,
 * because two callers of `createSessionStore` must see the same area.
 */
class MemoryStore implements KeyValueStore {
	#values = new Map<string, unknown>()
	#listeners = new Map<string, Set<(value: unknown) => void>>()

	async get<T>(key: string, fallback: T): Promise<T> {
		return this.#values.has(key) ? (this.#values.get(key) as T) : fallback
	}

	async set(key: string, value: unknown): Promise<void> {
		this.#values.set(key, value)
		for (const listener of this.#listeners.get(key) ?? []) listener(value)
	}

	async remove(key: string): Promise<void> {
		this.#values.delete(key)
		for (const listener of this.#listeners.get(key) ?? []) listener(undefined)
	}

	async entries(prefix: string): Promise<Array<[string, unknown]>> {
		return [...this.#values].filter(([key]) => key.startsWith(prefix))
	}

	watch(key: string, listener: (value: unknown) => void): () => void {
		const listeners = this.#listeners.get(key) ?? new Set<(value: unknown) => void>()
		listeners.add(listener)
		this.#listeners.set(key, listeners)
		return () => listeners.delete(listener)
	}
}

const fallback = new MemoryStore()

/**
 * Where a document gets the session area when it has `chrome.runtime` but not `chrome.storage`.
 *
 * That is the offscreen harness document exactly: it may only use `chrome.runtime`, so the area
 * that backs `/tmp` has to be fetched through the worker. The transport is injected rather than
 * imported, because `src/platform` must not depend on `src/browser` — the composition root that
 * knows both is what calls this (`src/harness/session.ts`), the same shape as `bindTabAttach`.
 *
 * `null` means "not configured", which is every document that has its own area or none at all.
 */
let remoteFactory: (() => KeyValueStore) | null = null

/** Which store `createSessionStore` would pick, for a boot report that has to be verifiable. */
export type SessionTransport = 'chrome' | 'injected' | 'memory'

/** Route the session area through something else. Call once, before the tree is loaded. */
export function setSessionTransport(factory: (() => KeyValueStore) | null): void {
	remoteFactory = factory
}

/** Which kind of store the current document uses, so a boot can say so instead of guessing. */
export function sessionTransport(): SessionTransport {
	if (getChrome()?.storage?.session) return 'chrome'
	return remoteFactory ? 'injected' : 'memory'
}

/**
 * Session storage: gone when the browser closes, which is exactly how long a browser-owned
 * id (a tab group id, say) means anything — and how long `/tmp` is allowed to remember a file.
 *
 * Chrome also empties the area on an extension reload or update, which is the second half of the
 * promise: a build that changes the shape of what it stores there cannot read a stranger's row.
 */
export function createSessionStore(): KeyValueStore {
	const chromeArea = getChrome()?.storage?.session
	if (chromeArea) return new ChromeStore('session')
	return remoteFactory?.() ?? fallback
}

/**
 * The session keys this layer owns.
 *
 * The other session-scoped keys are named where they are used (`pendingPageTabs` in the worker,
 * `search-tabs.v1` in `core/search`, `tab-groups.v1` in `core/tab-group`); they are not settings,
 * and a catalogue of them here would be a second list to keep true.
 */
export const STORAGE_KEYS = {
	/** When this browser session started; see `state/boot.ts`. */
	sessionStart: 'session-start.v1',
} as const
