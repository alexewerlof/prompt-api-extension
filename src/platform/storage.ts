import { getChrome } from './chrome'

/**
 * Session-scoped key/value persistence.
 *
 * This is the *only* persistence the platform layer still offers. Everything durable — settings,
 * memory, chats, pages, the filesystem — is in the one IndexedDB database (`state/db`), because
 * a projection has to be able to read all of it in one place.
 *
 * What is left here are facts whose whole meaning is a browser run: a tab queued for a panel
 * that is about to open, an omnibox prompt with a two-minute life, a tab group id. Storing them
 * durably would resurrect a tab id from a browser that has closed, so `chrome.storage.session` —
 * emptied when the browser closes — is exactly right.
 */
export interface KeyValueStore {
	get<T>(key: string, fallback: T): Promise<T>
	set(key: string, value: unknown): Promise<void>
	remove(key: string): Promise<void>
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

class WebStore implements KeyValueStore {
	#prefix = 'local-browser-ai:'

	async get<T>(key: string, fallback: T): Promise<T> {
		try {
			const raw = localStorage.getItem(this.#prefix + key)
			return raw === null ? fallback : (JSON.parse(raw) as T)
		} catch {
			return fallback
		}
	}

	async set(key: string, value: unknown): Promise<void> {
		try {
			localStorage.setItem(this.#prefix + key, JSON.stringify(value))
		} catch {
			// Quota or private mode; the in-memory store keeps working.
		}
	}

	async remove(key: string): Promise<void> {
		try {
			localStorage.removeItem(this.#prefix + key)
		} catch {
			// ignore
		}
	}

	watch(key: string, listener: (value: unknown) => void): () => void {
		const handler = (event: StorageEvent) => {
			if (event.key !== this.#prefix + key) return
			try {
				listener(event.newValue === null ? undefined : JSON.parse(event.newValue))
			} catch {
				listener(undefined)
			}
		}
		window.addEventListener('storage', handler)
		return () => window.removeEventListener('storage', handler)
	}
}

/**
 * Session storage: gone when the browser closes, which is exactly how long a browser-owned
 * id (a tab group id, say) means anything. A browser without the area falls back to the
 * web store, where the value simply outlives its usefulness and is re-checked on use.
 */
export function createSessionStore(): KeyValueStore {
	return getChrome()?.storage?.session ? new ChromeStore('session') : new WebStore()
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
