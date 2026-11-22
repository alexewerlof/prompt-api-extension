/**
 * The harness document's session storage: the real area, fetched through the worker.
 *
 * `chrome.storage.session` is what makes `/tmp` mean "gone when the browser closes"
 * (`src/state/fs/backends.ts`), and the offscreen harness document has only `chrome.runtime` of
 * the extension APIs (`ARCHITECTURE.md` §5). Without this the harness would fall back to an
 * in-memory map, which is worse than useless here: a scratch file written while no panel was open
 * would live and die with the harness document, so the one promise scratch makes would be false in
 * exactly the situation the harness exists for.
 *
 * It is a transport, not a store: `platform/storage.ts` chooses between chrome, this and memory,
 * and the choice is reported (`sessionTransport()`) so a boot can be verified rather than assumed.
 */

import { callBackground } from '../browser/client'
import { getChrome } from '../platform/chrome'
import type { KeyValueStore } from '../platform/storage'
import { setSessionTransport } from '../platform/storage'

/**
 * The session area over the worker's RPC.
 *
 * `watch` is a no-op on purpose: nothing subscribes to a session key — the scratch mount reloads
 * the tree when the filesystem says something changed, not when the area does — and a watcher
 * across documents would need an event channel nobody has asked for. It says so here rather than
 * silently returning a function that does nothing.
 */
export function createWorkerSessionStore(): KeyValueStore {
	return {
		async get<T>(key: string, fallback: T): Promise<T> {
			const answer = (await callBackground({ type: 'storage.session.get', key, fallback })) as {
				value: T
			}
			return answer.value
		},
		async set(key: string, value: unknown): Promise<void> {
			await callBackground({ type: 'storage.session.set', key, value })
		},
		async remove(key: string): Promise<void> {
			await callBackground({ type: 'storage.session.remove', key })
		},
		async entries(prefix: string): Promise<Array<[string, unknown]>> {
			const answer = (await callBackground({ type: 'storage.session.entries', prefix })) as {
				entries: Array<[string, unknown]>
			}
			return answer.entries
		},
		watch(): () => void {
			return () => {}
		},
	}
}

/**
 * Point the session area at the worker, when this document is the one that needs it.
 *
 * Called from the harness document's boot, **before** anything loads the tree: `createSessionStore`
 * is asked when a backend is built, so a transport installed afterwards would be ignored by a
 * scratch tree that had already loaded into memory.
 *
 * It decides for itself rather than being told, because the predicate is exactly the offscreen
 * document's situation and nothing else's: an extension document that has **no storage area of
 * its own**. The panel and Settings have one, and so does the e2e shim; a document with neither
 * `chrome.runtime` nor an area is an ordinary web page, where an injected transport would fail on
 * every call instead of falling back to memory.
 */
export function bindWorkerSession(): void {
	const api = getChrome()
	if (!api?.runtime || api.storage?.session) return
	setSessionTransport(() => createWorkerSessionStore())
}
