/**
 * Small pieces of panel state that outlive one panel document.
 *
 * The side panel is torn down whenever it is closed, so anything a reopened panel must know has
 * to be written down. Two things live here: **which chat this window was showing**, and **which
 * window this document is** — the second because the first is per window, and because the chat
 * claim needs a stable name for "here".
 *
 * A row in `meta` rather than a document of its own: one value per key, written only when it
 * changes, and read before the first render.
 */

import { getChrome } from '../platform/chrome'
import { readMeta, removeMeta, writeMeta } from './db/kv'

/** The `meta` key prefix. One record per window, suffixed with that window's own key. */
const UI_STATE = 'ui.state'

interface PanelState {
	/** The chat the panel was showing. `null` means it was showing a chat never saved. */
	conversationId: string | null
}

function normalize(value: unknown): PanelState {
	if (typeof value !== 'object' || value === null) return { conversationId: null }
	const id = (value as { conversationId?: unknown }).conversationId
	return { conversationId: typeof id === 'string' && id ? id : null }
}

/* ------------------------------------------------------------------ identity */

let ownerPromise: Promise<string> | null = null

/**
 * A stable name for **this panel document's window**, resolved once per document.
 *
 * It has to be the *window*, not the document: the side panel is destroyed and rebuilt every
 * time the user closes and opens it, and the point of the name is that the rebuilt panel is
 * recognised as the same place. `chrome.windows.getCurrent()` is that answer — a side panel
 * belongs to the window it is docked in, and two windows are two ids.
 *
 * The fallback exists for hosts without the windows API (a plain page in the dev sandbox): a
 * per-tab id in `sessionStorage`, which is per browsing context and survives a reload, so a
 * reloaded page is still recognised as itself.
 */
export function panelOwner(): Promise<string> {
	ownerPromise ??= resolveOwner()
	return ownerPromise
}

async function resolveOwner(): Promise<string> {
	const chromeApi = getChrome()
	// A panel opened as a **tab** (the fallback when the side panel cannot be shown) has a tab id,
	// and two such tabs in one window are two places: keying both by the window would let them both
	// claim one chat, which is the bug this file exists to prevent. A side panel has no tab of its
	// own — `tabs.getCurrent()` answers `undefined` — so it falls back to the window it is docked in.
	try {
		const tab = await chromeApi?.tabs?.getCurrent?.()
		if (typeof tab?.id === 'number') return `t${tab.id}`
	} catch {
		// No tab for this document; the window is the answer.
	}
	const windows = chromeApi?.windows
	if (windows?.getCurrent) {
		try {
			const window = await windows.getCurrent()
			if (typeof window?.id === 'number') return `w${window.id}`
		} catch {
			// Fall through to the per-document id.
		}
	}
	try {
		const key = 'lbai.panel'
		const existing = sessionStorage.getItem(key)
		if (existing) return existing
		const generated = `d${Math.random().toString(36).slice(2, 10)}`
		sessionStorage.setItem(key, generated)
		return generated
	} catch {
		// No session storage: this document is its own place for as long as it lives.
		return 'document'
	}
}

/** The key this window's remembered chat is stored under. */
async function stateKey(): Promise<string> {
	return `${UI_STATE}.${await panelOwner()}`
}

/* ------------------------------------------------------------ the open chat */

/** The chat this window was showing the last time its panel closed. */
export async function readOpenChatId(): Promise<string | null> {
	try {
		return normalize(await readMeta(await stateKey())).conversationId
	} catch {
		return null
	}
}

/**
 * Remember the chat on screen. A failed write is not worth surfacing: the panel works,
 * it just opens on a new chat next time.
 */
export async function writeOpenChatId(conversationId: string): Promise<void> {
	try {
		await writeMeta(await stateKey(), { conversationId } satisfies PanelState)
	} catch {
		// Storage full, unavailable or in private mode.
	}
}

/** Forget this window's remembered chat: it was deleted, so there is nothing left to reopen. */
export async function clearOpenChatId(): Promise<void> {
	try {
		await removeMeta(await stateKey())
	} catch {
		// ignore
	}
}
