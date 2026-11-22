/**
 * The session storage area, as the worker serves it to the harness document.
 *
 * Written as a function over an injected area rather than inline in `background.ts`, because the
 * worker is not unit-testable: everything there is top-level `chrome.*` calls. The behaviour that
 * matters is small and exact — read a key with its fallback, write one, delete one, list by
 * prefix — and it is worth a test that runs in a millisecond.
 *
 * Why it exists at all: `chrome.storage.session` is the only thing that makes `/tmp` mean "gone
 * when the browser closes" (`src/state/fs/backends.ts`), and the offscreen harness document has
 * **only `chrome.runtime`** of the extension APIs. A harness that fell back to the in-memory store
 * would keep its own scratch tree per document, so a file written while the panel was closed would
 * vanish when the harness restarted and survive nothing — the opposite of the contract.
 */

/** The slice of `chrome.storage.StorageArea` these handlers use. */
export interface SessionArea {
	get(key?: string): Promise<Record<string, unknown>>
	set(items: Record<string, unknown>): Promise<void>
	remove(key: string): Promise<void>
}

export interface SessionHandlers {
	get(key: string, fallback: unknown): Promise<{ value: unknown }>
	set(key: string, value: unknown): Promise<{ ok: true }>
	remove(key: string): Promise<{ ok: true }>
	entries(prefix: string): Promise<{ entries: Array<[string, unknown]> }>
}

/**
 * Build the handlers for one area.
 *
 * `fallback` is answered rather than `undefined` when the key is absent, so the caller's own
 * default survives the round trip: the harness cannot tell `undefined` from "no such key", and
 * every consumer of the session area supplies a fallback for exactly that reason.
 */
export function createSessionHandlers(area: SessionArea): SessionHandlers {
	return {
		async get(key, fallback) {
			const stored = await area.get(key)
			return { value: key in stored ? stored[key] : fallback }
		},
		async set(key, value) {
			await area.set({ [key]: value })
			return { ok: true }
		},
		async remove(key) {
			await area.remove(key)
			return { ok: true }
		},
		async entries(prefix) {
			// `get()` with no keys is the whole area: it is a handful of small keys, so filtering
			// here costs less than paging `getKeys()` and reading each.
			const all = await area.get()
			const entries: Array<[string, unknown]> = Object.entries(all).filter(([name]) => name.startsWith(prefix))
			return { entries }
		},
	}
}
