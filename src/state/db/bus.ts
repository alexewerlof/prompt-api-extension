/**
 * Change notification between the surfaces that share the database.
 *
 * `chrome.storage.onChanged` used to carry settings from Settings to the panel and back;
 * IndexedDB emits nothing, so this is that channel. One `BroadcastChannel` per browser,
 * one message per write, and a receiver ignores its own — the platform already does, which is
 * exactly the old behaviour (a write does not redraw the page that made it).
 *
 * The message names *what* changed rather than carrying the value: a reader re-reads the
 * database, so a message can never be the source of a stale copy, and settings are read
 * through the same path after a change as at boot.
 */

export type DatabaseScope =
	/** The settings document. */
	| 'settings'
	/** A chat header or its log. */
	| 'chats'
	/** A page or paste record. */
	| 'pages'
	/** The stored filesystem changed (the explorer refreshes its listing). */
	| 'fs'
	/**
	 * Which window is showing which chat. Its own scope because it is not a row a projection
	 * reads: a panel that hears it compares the claim with its own name and stops if it lost.
	 */
	| 'claims'

const CHANNEL = 'local-browser-ai:db'

type Listener = (scope: DatabaseScope) => void

let channel: BroadcastChannel | null = null
const listeners = new Set<Listener>()

function openChannel(): BroadcastChannel | null {
	if (typeof BroadcastChannel === 'undefined') return null
	if (!channel) {
		channel = new BroadcastChannel(CHANNEL)
		channel.onmessage = (event: MessageEvent<{ scope?: DatabaseScope }>) => {
			const scope = event.data?.scope
			if (!scope) return
			for (const listener of listeners) listener(scope)
		}
	}
	return channel
}

/** Tell every other surface that `scope` changed. A context does not receive its own message. */
export function notifyDatabase(scope: DatabaseScope): void {
	openChannel()?.postMessage({ scope })
}

/** Follow changes made elsewhere. Returns an unsubscribe function. */
export function watchDatabase(listener: Listener): () => void {
	openChannel()
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}
