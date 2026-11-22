import type { ErrorKind } from '../core/types'
import type { OmniboxPrompt } from '../core/omnibox'

export interface TabInfo {
	id: number
	windowId: number
	url: string
	title: string
	faviconUrl?: string
}

/** Mirrors `chrome.search.Disposition`; the enum is local so the panel needs no chrome API. */
export type SearchDisposition = 'CURRENT_TAB' | 'NEW_TAB' | 'NEW_WINDOW'

/**
 * What a search produced. `chrome.search.query` resolves `void`, so the tab is worked out
 * by the worker; it is best effort, because the results page may still be loading.
 */
export interface SearchResult {
	disposition: SearchDisposition
	tabId?: number
	url?: string
}

/**
 * The tab showing a card's page, and whether it had to be opened again.
 * A reopened tab is the extension's doing and joins the chat's tab group; a tab that was
 * already there is the user's, and is left where it is.
 */
export interface FocusPageResult {
	tabId?: number
	opened: boolean
}

/**
 * One tab the user asked to add, and the gesture that asked for it.
 *
 * The two gestures mean different things. "Add to chat" from the context menu is an explicit
 * request for *this* version of the page, so it always captures. The toolbar button adds the
 * page on screen too — but when that page is already in the chat, the click is ambiguous, so
 * the panel asks instead of guessing. The badge says `✓` there for the same reason.
 */
export interface PendingPageAdd {
	tabId: number
	via: 'toolbar' | 'menu'
}

/** Whether the page on screen answers a live message, and which document it is. */
export interface LiveState {
	live: boolean
	url?: string
	title?: string
}

export type BackgroundRequest =
	| { type: 'page.pending' }
	| { type: 'prompt.pending' }
	| { type: 'page.focus'; tabId?: number; url: string }
	| { type: 'tab.info'; tabId?: number }
	/*
	 * The open tabs, for the one document that cannot read them.
	 *
	 * The harness has only `chrome.runtime`, so `/proc/tabs` — a listing that costs no permission
	 * and no grant, and the only place a model learns which pages are open — would be an empty
	 * directory in the document that runs it. The worker holds the `tabs` permission, so it answers
	 * with the same records the panel builds.
	 */
	| { type: 'tabs.list' }
	| { type: 'tab.extract'; tabId?: number }
	| { type: 'tab.selection'; tabId?: number }
	| { type: 'tab.open'; url: string; newWindow?: boolean }
	| { type: 'tab.live.install'; tabId?: number; urls?: string[] }
	| { type: 'tab.live.refresh'; tabId?: number; urls?: string[] }
	| { type: 'tab.live.state'; url: string }
	| { type: 'tab.live.read'; url: string }
	| { type: 'search.query'; text: string; disposition: SearchDisposition; conversationId: string }
	| { type: 'harness.ensure' }
	/*
	 * The four below exist because the harness document has **only `chrome.runtime`** of the
	 * extension APIs. `chrome.storage.session` backs `/tmp`, and a harness that fell back to an
	 * in-memory map would make a scratch file look like it survived when it had not, so the
	 * worker is the area's owner and these are the four operations it answers.
	 */
	| { type: 'storage.session.get'; key: string; fallback: unknown }
	| { type: 'storage.session.set'; key: string; value: unknown }
	| { type: 'storage.session.remove'; key: string }
	| { type: 'storage.session.entries'; prefix: string }
	| { type: 'permissions.has'; origins: string[] }

export interface RequestResults {
	'page.pending': { pages: PendingPageAdd[] }
	'prompt.pending': { prompt: OmniboxPrompt | null }
	'page.focus': FocusPageResult
	'tab.info': TabInfo
	'tabs.list': import('../vfs/proc/tabs').TabEntry[]
	'tab.extract': import('./extract/inject/types').InjectResult
	'tab.selection': { text: string }
	'tab.open': { tabId?: number }
	'tab.live.install': LiveState
	'tab.live.refresh': { live: boolean }
	'tab.live.state': { live: boolean }
	'tab.live.read': { live: boolean; result?: import('./extract/inject/types').InjectResult }
	'search.query': SearchResult
	'harness.ensure': HarnessStatus
	'storage.session.get': { value: unknown }
	'storage.session.set': { ok: true }
	'storage.session.remove': { ok: true }
	'storage.session.entries': { entries: Array<[string, unknown]> }
	'permissions.has': { granted: boolean }
}

export type BackgroundResponse =
	{ ok: true; value: unknown } | { ok: false; error: { kind: ErrorKind; message: string } }

export type BackgroundEvent =
	| { type: 'page.add'; tabId: number; via: PendingPageAdd['via'] }
	| { type: 'prompt.add' }
	| { type: 'selection.add'; text: string; tabId: number; url: string; title: string }

export const RPC_FLAG = '__lbai_rpc__'
export const EVENT_FLAG = '__lbai_event__'
/**
 * The flag on a message between the worker and the harness document.
 *
 * A third envelope, because the three peers are three pairs: the panel asks the worker
 * (`RPC_FLAG`), the worker nudges every surface (`EVENT_FLAG`), and the worker and the harness
 * document talk to each other (`HARNESS_FLAG`). One shape per pair is what lets each listener
 * say "not mine" by looking at a single property — and it must, because `runtime.sendMessage`
 * reaches every extension context, so a listener that guessed would answer a question put to
 * somebody else.
 */
export const HARNESS_FLAG = '__lbai_harness__'

/**
 * What the harness document reports about itself.
 *
 * Deliberately small: it is the answer to "is the run host up", which is the only question the
 * worker asks before it decides whether to create one. What the harness knows about a run is a
 * fact of the database, not of this message.
 */
export interface HarnessReport {
	/** True once the shared modules are loaded and it can answer.
	 *
	 * The document is created before its script runs, so "the context exists" and "the harness is
	 * usable" are different facts and the difference is a boot that is still in flight.
	 */
	ready: boolean
	/** The document's own address, so two contexts can be told apart in a log. */
	href: string
	startedAt: number
	/**
	 * Which area `/tmp` really has.
	 *
	 * `chrome` when the document has its own storage area, `injected` when it goes through the
	 * worker (which is what the offscreen document must do — it has only `chrome.runtime`), and
	 * `memory` when there is no browser at all. Reported rather than assumed, so a test can prove
	 * the transport was taken instead of asserting that some code ran.
	 */
	session: 'chrome' | 'injected' | 'memory'
	/**
	 * True when this document owns the chat: it runs the turn and appends the log.
	 *
	 * Advertised rather than assumed, because it is the one fact a panel must not guess. A host
	 * that answered `ready` but not this is only a page that booted, and the panel keeps doing the
	 * work itself rather than pointing its view at nothing.
	 */
	ownsLog?: boolean
	/** Why the last boot failed, when it did. Absent on success. */
	failure?: string
}

/** What the worker may ask the harness document. One question so far. */
export type HarnessRequest = { type: 'harness.ping' }

/**
 * Whether the harness document exists and, if it answered, what it said.
 *
 * The two facts are separate on purpose. A document is created before its script runs, so a panel
 * that boots at the same moment as the browser can find one that is not answering yet — and that
 * document *will* own the run, so "exists but not ready" means wait, not "there is no host".
 */
export interface HarnessStatus {
	/** True only when a document exists **and** its script has finished booting. */
	running: boolean
	/** True when a document exists at all, whether or not it has booted. */
	exists: boolean
	report?: HarnessReport
}

export interface HarnessEnvelope {
	[HARNESS_FLAG]: true
	request: HarnessRequest
}

export type HarnessResponse = { ok: true; value: HarnessReport } | { ok: false; error: string }

export function isHarnessEnvelope(message: unknown): message is HarnessEnvelope {
	return (
		typeof message === 'object' && message !== null && (message as Record<string, unknown>)[HARNESS_FLAG] === true
	)
}

/** Build a message for the harness document. */
export function harnessMessage(request: HarnessRequest): HarnessEnvelope {
	return { [HARNESS_FLAG]: true, request }
}

export interface RpcEnvelope {
	[RPC_FLAG]: true
	request: BackgroundRequest
}

export interface EventEnvelope {
	[EVENT_FLAG]: true
	event: BackgroundEvent
}

export function isRpcEnvelope(message: unknown): message is RpcEnvelope {
	return typeof message === 'object' && message !== null && (message as Record<string, unknown>)[RPC_FLAG] === true
}

export function isEventEnvelope(message: unknown): message is EventEnvelope {
	return typeof message === 'object' && message !== null && (message as Record<string, unknown>)[EVENT_FLAG] === true
}
