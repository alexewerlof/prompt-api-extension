import { AppError, toAppError } from '../providers/errors'
import { readPendingOmniboxPrompt, normalizeOmniboxPrompt, OMNIBOX_SUGGESTION } from '../core/omnibox'
import type { OmniboxPrompt } from '../core/omnibox'
import { markdownViewPath } from '../core/markdown-view'
import { delay, isHttpUrl } from '../core/util'
import { documentKey, sameDocument } from '../core/page-url'
import { planSearch, readSearchTab, SEARCH_TABS_KEY, withSearchTab } from '../core/search'
import { hasHostAccess } from '../platform/permissions'
import { ensureInstallStamp, recordSessionStart } from '../state/boot'
import { CONTEXT_MENU_ITEMS, MENU_ADD, MENU_MARKDOWN } from './menus'
import { extractPageInPageContext } from 'virtual:lbai-extractor'
import { installLiveBridge } from 'virtual:lbai-live'
import { badgeFor, badgeState, type BadgeFacts } from './badge'
import { describeOpenTabs } from '../vfs/proc/tabs'
import { createSessionHandlers } from './session-rpc'
import { liveRequest, type LiveRequest } from './live/messages'
import type { InjectResult } from './extract/inject/types'
import {
	EVENT_FLAG,
	harnessMessage,
	isRpcEnvelope,
	type BackgroundEvent,
	type BackgroundRequest,
	type BackgroundResponse,
	type FocusPageResult,
	type HarnessReport,
	type HarnessResponse,
	type HarnessStatus,
	type PendingPageAdd,
	type SearchDisposition,
	type SearchResult,
	type TabInfo,
} from './protocol'

const PENDING_PAGES_KEY = 'pendingPageTabs'
const PENDING_PROMPT_KEY = 'pendingOmniboxPrompt'

const RESTRICTED_URL =
	/^(chrome|edge|brave|opera|vivaldi|about|devtools|view-source|chrome-extension|moz-extension|file):/i

function log(...args: unknown[]): void {
	// `console.debug` is hidden at the default level in the service worker devtools.
	console.info('[lbai]', ...args)
}

/* --------------------------------------------------------------- panel wiring */

/**
 * The toolbar button adds the page on screen; it is not a panel toggle.
 *
 * `openPanelOnActionClick: true` is Chrome's own "show and hide the panel" behavior, and
 * while it is on `action.onClicked` never fires — so the add needs it *off*, and this has
 * to run on every worker start because a profile may still carry the v3 setting. Chrome's
 * own close button already hides the panel, so nothing is lost by dropping the toggle.
 */
async function ensureToolbarAddsPage(): Promise<void> {
	try {
		const behavior = await chrome.sidePanel.getPanelBehavior?.()
		if (behavior?.openPanelOnActionClick !== false) {
			await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false })
			console.info('[lbai] toolbar button adds the page on screen')
		}
	} catch (error) {
		console.warn('[lbai] could not set the side panel behavior', error)
	}
}

/**
 * Tabs the user asked to add, drained by the panel as it opens. Kept in memory so a
 * panel that loads immediately can take them without racing the storage write, and in
 * session storage so a restarted worker can still answer.
 *
 * The gesture travels with the tab: the panel has to know whether the click was the context
 * menu's "Add to chat" (an explicit add, always captured) or the toolbar button (a click on a
 * page that may already be in the chat, which asks instead). Both gestures grant `activeTab`,
 * so both can also leave a live bridge behind.
 */
let pendingPageAdds: PendingPageAdd[] = []

function queuePageTab(tabId: number, via: PendingPageAdd['via']): void {
	// Adding the same tab twice is a no-op, not a duplicate page; the later gesture wins,
	// because it is the one the user most recently meant.
	pendingPageAdds = [...pendingPageAdds.filter((entry) => entry.tabId !== tabId), { tabId, via }]
	// Fire and forget: never await before opening the panel.
	chrome.storage.session.set({ [PENDING_PAGES_KEY]: pendingPageAdds }).catch(() => {
		// `storage.session` is unavailable in some forks; memory still works.
	})
}

async function takePendingPageAdds(): Promise<PendingPageAdd[]> {
	const fromMemory = pendingPageAdds
	pendingPageAdds = []
	if (fromMemory.length > 0) {
		chrome.storage.session.remove(PENDING_PAGES_KEY).catch(() => {})
		return fromMemory
	}
	try {
		const stored = await chrome.storage.session.get(PENDING_PAGES_KEY)
		const entries = stored[PENDING_PAGES_KEY]
		await chrome.storage.session.remove(PENDING_PAGES_KEY)
		return Array.isArray(entries) ? entries.filter(isPendingPageAdd) : []
	} catch {
		return []
	}
}

/** A stored entry from this build or none: the shape is read strictly, never guessed. */
function isPendingPageAdd(value: unknown): value is PendingPageAdd {
	if (!value || typeof value !== 'object') return false
	const entry = value as Partial<PendingPageAdd>
	return typeof entry.tabId === 'number' && (entry.via === 'toolbar' || entry.via === 'menu')
}

/**
 * Tell open panels what happened. Resolves `true` only when a panel answered: with no
 * receiver at all `sendMessage` rejects, which is the only way to tell "the panel is
 * closed" from "the panel already has it".
 */
async function broadcast(event: BackgroundEvent): Promise<boolean> {
	try {
		await chrome.runtime.sendMessage({ [EVENT_FLAG]: true, event })
		return true
	} catch {
		// No panel is listening; that is normal when the panel is closed.
		return false
	}
}

/* ---------------------------------------------------------------- the harness */

/** The page the worker loads as an offscreen document. Registered in `vite.config.ts`. */
const HARNESS_PATH = 'harness.html'

/**
 * Whether an offscreen document exists.
 *
 * Two probes, because the API moved: `runtime.getContexts` (Chrome 116+) is the exact question,
 * and `offscreen.hasDocument` (150+) is the convenience. A browser with neither answers "no",
 * which costs one `createDocument` whose own refusal is caught — never a crash.
 */
async function harnessExists(): Promise<boolean> {
	try {
		const contexts = await chrome.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
		if (contexts) return contexts.length > 0
	} catch {
		// Older Chrome; fall through to the other probe.
	}
	try {
		return (await chrome.offscreen.hasDocument?.()) === true
	} catch {
		return false
	}
}

/** One creation at a time: two callers in the same tick must not both call `createDocument`. */
let creatingHarness: Promise<boolean> | null = null

/**
 * Start the harness document if it is not already running.
 *
 * **Idempotent and single-flight.** Chrome allows one offscreen document per profile and
 * refuses a second `createDocument`, so the check comes first; and because a worker can be
 * woken by two messages at once, the whole thing is one shared promise rather than a
 * check-then-create that two callers could interleave.
 *
 * A document created a moment ago has not run its script yet, so this answers "the context
 * exists" — `pingHarness` is what says whether it is *ready*.
 */
function ensureHarness(): Promise<boolean> {
	creatingHarness ??= createHarness().finally(() => {
		creatingHarness = null
	})
	return creatingHarness
}

async function createHarness(): Promise<boolean> {
	try {
		if (await harnessExists()) return true
		await chrome.offscreen.createDocument({
			url: HARNESS_PATH,
			// The document exists for the DOM: page parsing needs it, and a service worker has
			// none. It also happens to be the one host with no lifetime cap, which is why a run
			// can live there (§5) — the reason string has to name the API's own vocabulary.
			reasons: ['DOM_PARSER'],
			justification:
				'Runs the chat loop and reads pages, so an answer keeps going while the side panel is closed.',
		})
		log('harness document created')
		return true
	} catch (error) {
		// A document created by a race is not a failure: the second caller lost, and the
		// document it wanted is there.
		if (await harnessExists()) return true
		console.warn('[lbai] could not start the harness document', error)
		return false
	}
}

/**
 * Ask the harness document what it is.
 *
 * `runtime.sendMessage` reaches every extension context, so the harness envelope is the only
 * thing that answers; a missing receiver rejects, which is how a document that exists but has
 * not booted (or was destroyed between the probe and the send) reads as "not ready".
 */
async function pingHarness(): Promise<HarnessReport | null> {
	try {
		const answer = (await chrome.runtime.sendMessage(harnessMessage({ type: 'harness.ping' }))) as
			HarnessResponse | undefined
		return answer?.ok ? answer.value : null
	} catch {
		return null
	}
}

/** The answer to `harness.ensure`: the document exists, and whether its script has finished. */
async function harnessStatus(): Promise<HarnessStatus> {
	const exists = await ensureHarness()
	if (!exists) return { running: false, exists: false }
	const report = await pingHarness()
	return { running: report?.ready === true, exists: true, ...(report ? { report } : {}) }
}

/* --------------------------------------------------------------- the watchdog */

/** The alarm that keeps the run host alive. Named, so nothing else can collide with it. */
export const HARNESS_ALARM = 'harness-watchdog'

/**
 * How often the watchdog looks, in minutes.
 *
 * Chrome clamps a periodic alarm to 30 s (120+) and a minute before that, so 0.5 is "as often as
 * this browser allows" rather than a number with meaning of its own. The alarm is a safety net,
 * not a heartbeat: an offscreen document has no lifetime cap, so the only way it disappears is a
 * browser quit (which `onStartup` covers), an extension update (`onInstalled`), or a creation
 * that failed transiently with nobody watching — and the last one is what this exists for.
 */
const HARNESS_WATCH_MINUTES = 0.5

/**
 * Create the watchdog alarm if it is missing.
 *
 * `chrome.alarms.get` first, because calling `create` on every worker start would reset the
 * period on each wake — a worker woken every 20 s by a message would then never let the alarm
 * fire. `alarms` survives the worker being killed, which is the whole reason it is used here
 * rather than a timer: a `setTimeout` in a service worker is a promise Chrome breaks.
 */
async function ensureHarnessWatchdog(): Promise<void> {
	try {
		const existing = await chrome.alarms?.get(HARNESS_ALARM)
		if (existing) return
		// `create` returns `void` in the API, but some forks answer a promise; awaited for that
		// reason rather than left floating.
		await chrome.alarms?.create(HARNESS_ALARM, { periodInMinutes: HARNESS_WATCH_MINUTES })
	} catch (error) {
		// A fork without `alarms` still has `onInstalled`/`onStartup`, so the host is started on
		// the events that matter; the watchdog is the extra guard, not the only one.
		console.warn('[lbai] could not start the harness watchdog', error)
	}
}

/**
 * The watchdog fired: make sure the run host exists.
 *
 * This is also where a `queued` run will be resumed once the harness owns the loop
 * (`ARCHITECTURE.md` §6): the alarm is the only thing that runs while no panel and no document
 * exist, so it is the one place that can notice work nobody is doing.
 */
async function runHarnessWatchdog(): Promise<void> {
	const started = await ensureHarness()
	if (!started) return
	const report = await pingHarness()
	if (report?.ready !== true) log('watchdog: the harness document exists but has not booted')
}

/**
 * The session area, as the harness document asks for it.
 *
 * The offscreen document has only `chrome.runtime`, so these four operations are how it reaches
 * the area that backs `/tmp`. The handlers are a function over an injected area
 * (`session-rpc.ts`) precisely so their behaviour is unit-tested; this only supplies the area and
 * refuses honestly when a fork has none.
 */
async function handleSessionRequest(
	request: Extract<
		BackgroundRequest,
		{ type: 'storage.session.get' | 'storage.session.set' | 'storage.session.remove' | 'storage.session.entries' }
	>,
): Promise<unknown> {
	const area = chrome.storage?.session
	if (!area) throw new AppError('unsupported', 'This browser has no session storage area.')
	const handlers = createSessionHandlers(area)
	switch (request.type) {
		case 'storage.session.get':
			return handlers.get(request.key, request.fallback)
		case 'storage.session.set':
			return handlers.set(request.key, request.value)
		case 'storage.session.remove':
			return handlers.remove(request.key)
		case 'storage.session.entries':
			return handlers.entries(request.prefix)
	}
}

/** The panel as a tab: the same UI when the sidebar cannot be shown. */
async function openPanelTab(): Promise<void> {
	const url = chrome.runtime.getURL('side-panel.html')
	try {
		// Matching by URL is best effort: without the `tabs` permission some URLs are
		// hidden, and a failed query must not prevent the fallback.
		const tabs = await chrome.tabs.query({}).catch(() => [])
		const existing = tabs.find((tab) => tab.url === url)
		if (existing?.id !== undefined) {
			await chrome.tabs.update(existing.id, { active: true })
			return
		}
	} catch {
		// Fall through to creating a tab.
	}
	try {
		await chrome.tabs.create({ url })
	} catch (fallbackError) {
		console.error('[lbai] could not open a fallback tab', fallbackError)
	}
}

/**
 * Show the side panel. Call it synchronously inside a gesture handler and keep the
 * promise: awaiting anything first, even a `tabs.query`, loses the gesture.
 *
 * Never throws, so a caller can start it before its own async work: a missing API or a
 * missing window is reported as a rejection and handled like a refusal.
 */
function openSidePanel(windowId: number | undefined): Promise<void> {
	if (windowId === undefined) return Promise.reject(new Error('No window to open the panel in.'))
	try {
		return chrome.sidePanel.open({ windowId })
	} catch (error) {
		return Promise.reject(error instanceof Error ? error : new Error(String(error)))
	}
}

/**
 * Open the panel from the context menu.
 *
 * If the API is missing or refuses to open (older Chrome, no gesture, panel disabled),
 * fall back to the same UI in a tab so the click still does something.
 */
function openPanel(windowId: number | undefined): void {
	if (windowId === undefined) {
		console.warn('[lbai] cannot open the panel without a window id')
		return
	}
	openSidePanel(windowId).catch((error) => {
		console.error('[lbai] sidePanel.open failed, opening a tab instead', error)
		void openPanelTab()
	})
}

/**
 * Add from a gesture: open the panel, queue the tab, tell open panels.
 *
 * A selection is sent *alongside* the page, never instead of it: the panel quotes the
 * text into the draft and captures the page it came from, so the model knows the title
 * and URL and can read the rest of the page in the shell.
 */
function addFromMenu(
	tabId: number,
	windowId: number | undefined,
	selection?: { text: string; url: string; title: string },
): void {
	log('add page requested for tab', tabId)
	openPanel(windowId)
	// The page stays connected after the capture, so a later question can read it as it is
	// then without a second gesture. Best effort: an add whose bridge failed is still an add.
	void ensureLiveBridge(tabId)
	queuePageTab(tabId, 'menu')
	void broadcast({ type: 'page.add', tabId, via: 'menu' })
	if (selection) void broadcast({ type: 'selection.add', tabId, ...selection })
}

/**
 * The toolbar button: add the page on screen, opening the panel on it if it was closed.
 *
 * Clicking the action is one of the gestures that grants `activeTab`, so the page is
 * captured exactly as a context-menu add would capture it — no site permission is asked
 * for.
 *
 * A restricted page (an internal one, a file, a PDF) has nothing to extract, so there the
 * button only opens the panel. That is deliberate and is why the action is never disabled:
 * the badge on such a page is a grey dash, and this click is the dependable way into the
 * panel from a page the extension cannot read.
 *
 * The open has to start inside the gesture, before anything is awaited; the tab is queued
 * and the panel nudged in the same tick, and a fallback tab is opened only when the panel
 * refused *and* nothing took the nudge, so an already-open panel is never duplicated.
 */
function addFromToolbar(tab: chrome.tabs.Tab | undefined): void {
	if (tab?.id === undefined) return
	if (!tab.url || RESTRICTED_URL.test(tab.url)) {
		log('toolbar button on a page it cannot read')
		openPanel(tab.windowId)
		return
	}

	log('toolbar add requested for tab', tab.id)
	const opening = openSidePanel(tab.windowId).then(
		() => true,
		(error: unknown) => {
			console.warn('[lbai] sidePanel.open from the toolbar failed', error)
			return false
		},
	)

	// The click is the gesture that grants `activeTab`, so it is also the moment to leave the
	// page connected — and the badge turns green for its own reason, which is that it is true.
	void ensureLiveBridge(tab.id)
	queuePageTab(tab.id, 'toolbar')
	void broadcast({ type: 'page.add', tabId: tab.id, via: 'toolbar' }).then((delivered) => {
		if (delivered) return
		void opening.then((opened) => {
			if (!opened) void openPanelTab()
		})
	})
}

/* -------------------------------------------------------------------- omnibox */

/**
 * The window the address bar belonged to, remembered so the panel can be opened *before*
 * the handler awaits anything. A cold worker learns it on start; both paths are best
 * effort, and the tab fallback covers the case where neither is ready.
 */
let focusedWindowId: number | undefined

chrome.windows.onFocusChanged.addListener((windowId) => {
	if (windowId === chrome.windows.WINDOW_ID_NONE) return
	focusedWindowId = windowId
})

void chrome.windows
	.getLastFocused({ populate: false })
	.then((window) => {
		if (window.id !== undefined) focusedWindowId = window.id
	})
	.catch(() => {
		// Without a window id the handler opens nothing and the fallback takes over.
	})

/**
 * The prompt accepted in the address bar, newest wins.
 *
 * One slot rather than a queue: two lines typed in a row mean the second one, and a
 * queue would start one chat per line.
 */
let pendingOmniboxPrompt: OmniboxPrompt | null = null

/** Serializes taking, so the boot drain and an event nudge cannot both take one entry. */
let promptChain: Promise<unknown> = Promise.resolve()

function queueOmniboxPrompt(prompt: OmniboxPrompt): void {
	pendingOmniboxPrompt = prompt
	// Fire and forget: the in-memory copy is read first, and `storage.session` only has to
	// survive a worker restart.
	chrome.storage.session.set({ [PENDING_PROMPT_KEY]: prompt }).catch(() => {
		// `storage.session` is unavailable in some forks; memory still works.
	})
}

async function readAndClearPrompt(): Promise<OmniboxPrompt | null> {
	const fromMemory = readPendingOmniboxPrompt(pendingOmniboxPrompt)
	if (fromMemory) {
		pendingOmniboxPrompt = null
		chrome.storage.session.remove(PENDING_PROMPT_KEY).catch(() => {})
		return fromMemory
	}
	try {
		const stored = await chrome.storage.session.get(PENDING_PROMPT_KEY)
		// A submit that landed while the read was in flight is newer than the stored one.
		const arrived = readPendingOmniboxPrompt(pendingOmniboxPrompt)
		const prompt = arrived ?? readPendingOmniboxPrompt(stored[PENDING_PROMPT_KEY])
		if (arrived) pendingOmniboxPrompt = null
		await chrome.storage.session.remove(PENDING_PROMPT_KEY)
		return prompt
	} catch {
		return null
	}
}

function takePendingOmniboxPrompt(): Promise<OmniboxPrompt | null> {
	const take = promptChain.then(readAndClearPrompt, readAndClearPrompt)
	promptChain = take.catch(() => undefined)
	return take
}

/** The active tab, without the scriptability checks the extraction path makes. */
async function activeTabId(): Promise<number | undefined> {
	try {
		const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
		return tab?.id
	} catch {
		return undefined
	}
}

/**
 * A prompt accepted in the address bar: a new chat on the current page.
 *
 * Same handoff as "Add to chat" — store the entry, nudge the panel — because an open
 * panel and one that boots from this click must take the same single entry. Accepting a
 * suggestion is a user gesture, so the sidebar is attempted first and the panel-as-a-tab
 * fallback runs only when neither the sidebar nor an open panel took the prompt.
 */
function enterOmniboxPrompt(text: string, disposition: chrome.omnibox.OnInputEnteredDisposition): void {
	const content = normalizeOmniboxPrompt(text)
	if (!content) return
	log('omnibox prompt', disposition)

	// Start the open before anything is awaited, so the gesture is still alive.
	const opening = openSidePanel(focusedWindowId).then(
		() => true,
		(error: unknown) => {
			console.warn('[lbai] sidePanel.open from the omnibox failed', error)
			return false
		},
	)

	void (async () => {
		const tabId = await activeTabId()
		const prompt: OmniboxPrompt = { text: content, createdAt: Date.now() }
		if (tabId !== undefined) prompt.tabId = tabId
		queueOmniboxPrompt(prompt)

		// Alt+Enter asks for a tab, which is also the way out when the sidebar refuses.
		if (disposition === 'newForegroundTab') {
			await openPanelTab()
			return
		}
		const delivered = await broadcast({ type: 'prompt.add' })
		if (!(await opening) && !delivered) await openPanelTab()
	})()
}

/**
 * The keyword itself lives in the manifest, which is the only place Chrome reads it;
 * the description row does not survive a worker restart, so it is set on every start.
 */
function ensureOmniboxSuggestion(): void {
	try {
		void chrome.omnibox.setDefaultSuggestion({ description: OMNIBOX_SUGGESTION }).catch(() => {
			// The omnibox API is missing in some forks; the keyword still works without it.
		})
	} catch {
		// Same: no suggestion row is a cosmetic loss.
	}
}

chrome.omnibox.onInputEntered.addListener(enterOmniboxPrompt)

/* ------------------------------------------------------------------ extraction */

function assertScriptable(url: string | undefined): asserts url is string {
	if (!url) {
		throw new AppError(
			'permission',
			'The extension has no access to this tab yet. Use the right-click menu on the page to add it.',
		)
	}
	if (RESTRICTED_URL.test(url)) {
		throw new AppError('unsupported', 'Browser pages and extension pages cannot be read.')
	}
}

async function readTabInfo(tabId?: number): Promise<TabInfo> {
	const tab =
		tabId === undefined
			? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
			: await chrome.tabs.get(tabId)
	if (!tab?.id) throw new AppError('permission', 'No active tab found.')
	assertScriptable(tab.url)
	return {
		id: tab.id,
		windowId: tab.windowId,
		url: tab.url,
		title: tab.title ?? tab.url,
		faviconUrl: tab.favIconUrl,
	}
}

async function runExtraction(tabId: number | undefined, mode: 'page' | 'selection') {
	const info = await readTabInfo(tabId)
	try {
		const results = await chrome.scripting.executeScript({
			target: { tabId: info.id },
			func: extractPageInPageContext,
			args: [{ mode }],
		} as unknown as chrome.scripting.ScriptInjection)
		const result = results[0]?.result as InjectResult | undefined
		if (!result) throw new AppError('unsupported', 'The page returned no content.')
		if (result.error) throw new AppError('unsupported', result.error)
		return result
	} catch (error) {
		if (error instanceof AppError) throw error
		throw new AppError(
			'permission',
			'Could not read this page. Re-open the extension from the toolbar so it gets temporary access to the tab.',
			{ cause: error },
		)
	}
}

/* ---------------------------------------------------------------- live bridge */

/**
 * Whether a tab can hold the live bridge: a real page, not a browser or extension one.
 *
 * The same test extraction makes, kept beside it so "can I read this tab" has one answer on
 * the badge and on the capture. A `file:` page is excluded for the same reason the manifest
 * never asks for it.
 */
function canCarryBridge(url: string | undefined): url is string {
	return Boolean(url) && isHttpUrl(url) && !RESTRICTED_URL.test(url)
}

/**
 * Put the bridge into a tab and report whether it took.
 *
 * It needs `activeTab` or a host grant, which every caller already has: a gesture just
 * happened, or the origin is already allowed. A restricted page and a page that refuses the
 * injection both answer false, because to a caller they are the same fact.
 */
async function ensureLiveBridge(tabId: number): Promise<boolean> {
	try {
		const results = await chrome.scripting.executeScript({
			target: { tabId },
			func: installLiveBridge,
		} as unknown as chrome.scripting.ScriptInjection)
		return Boolean(results[0]?.result)
	} catch (error) {
		log('the page did not accept the live bridge', error)
		return false
	}
}

/** A page that answers is a page that is connected; one that does not is one to add again. */
const LIVE_TIMEOUT_MS = 500

function askLive<T>(message: LiveRequest, tabId: number) {
	return new Promise<T | undefined>((resolve) => {
		const timer = setTimeout(() => resolve(undefined), LIVE_TIMEOUT_MS)
		chrome.tabs.sendMessage(tabId, message).then(
			(answer: unknown) => {
				clearTimeout(timer)
				resolve(answer as T | undefined)
			},
			() => {
				// No receiver at all: the document changed, or the bridge was never installed.
				clearTimeout(timer)
				resolve(undefined)
			},
		)
	})
}

/**
 * Whether the page in this tab answers, *and* is the document the tab is showing.
 *
 * The address check is the part that keeps the badge honest. A tab can hold a document the
 * bridge answered from a moment ago — a restored page, a prerendered one, a frame that kept a
 * listener — and a colour that described a different document is exactly the kind of lie a
 * reader cannot see. So the answer has to name the address the tab is on.
 */
async function probeBridge(tabId: number, url: string | undefined): Promise<boolean> {
	if (!canCarryBridge(url)) return false
	const answer = await askLive<{ url?: string }>(liveRequest('live.ping'), tabId)
	return sameDocument(answer?.url, url)
}

/* ------------------------------------------------------- the chat's page list */

/**
 * The addresses the open chat holds.
 *
 * The panel owns membership — it is the chat — so the worker is told rather than guessing, and
 * keeps the copy in `chrome.storage.session` so a worker that slept still knows which symbol to
 * paint. Nothing here decides what a page is; it only remembers the list the panel last sent.
 */
const CHAT_PAGES_KEY = 'chatPageUrls'
let chatPageUrls: string[] = []
let chatPagesLoaded = false

async function chatPages(): Promise<string[]> {
	if (chatPagesLoaded) return chatPageUrls
	chatPagesLoaded = true
	try {
		const stored = await chrome.storage.session.get(CHAT_PAGES_KEY)
		const urls = stored[CHAT_PAGES_KEY]
		if (Array.isArray(urls)) chatPageUrls = urls.filter((url): url is string => isHttpUrl(url))
	} catch {
		// No session store: every page reads as "not in this chat", and a click asks for real.
	}
	return chatPageUrls
}

async function rememberChatPages(urls: string[]): Promise<void> {
	chatPageUrls = urls.filter((url): url is string => isHttpUrl(url))
	chatPagesLoaded = true
	try {
		await chrome.storage.session.set({ [CHAT_PAGES_KEY]: chatPageUrls })
	} catch {
		// The in-memory copy still answers; the stored one only has to survive a worker sleep.
	}
}

/** Whether the open chat holds this page. The one place that question is answered here. */
function inChat(url: string | undefined, urls: string[]): boolean {
	return urls.some((entry) => sameDocument(entry, url))
}

/**
 * Paint the badge for one tab, and say in the log why.
 *
 * The facts are passed whole, so a call site cannot state one and forget the other. Nothing is
 * remembered: the tab is the source of truth, and a badge that disagrees with the page is worse
 * than no badge. The reason travels with the log line because "the badge was wrong" is otherwise
 * a report nobody can reproduce.
 *
 * The action itself is never disabled. `chrome.action.disable` would grey the icon, but it also
 * stops `action.onClicked` — and on an unreadable page that click is the dependable way to open
 * the panel. A grey dash says "nothing to add here" without taking the way in away.
 */
async function paintBadge(tabId: number, facts: BadgeFacts, why: string): Promise<void> {
	const state = badgeState(facts)
	const spec = badgeFor(state)
	log('badge', state, `tab ${tabId}`, why)
	try {
		await chrome.action.setBadgeBackgroundColor({ tabId, color: spec.color })
		await chrome.action.setBadgeText({ tabId, text: spec.text })
		await chrome.action.setTitle({ tabId, title: spec.title })
	} catch {
		// The tab closed between the event and the paint; there is no badge to correct.
	}
}

/** Probe the tab, then paint it. The default path for anything that is not a fresh injection. */
async function refreshBadge(tabId: number, url: string | undefined): Promise<void> {
	const member = inChat(url, await chatPages())
	if (!canCarryBridge(url)) {
		await paintBadge(tabId, { readable: false, live: false, member }, 'a page the extension cannot read')
		return
	}
	const live = await probeBridge(tabId, url)
	await paintBadge(tabId, { readable: true, live, member }, live ? 'the page answered' : 'the page did not answer')
}

/**
 * Every tab, painted for a fresh browser session.
 *
 * Presence is unknown until a tab answers, so each is painted orange and the tick or plus on a
 * granted site is corrected when the tab is next activated. Painting green here would be a
 * claim nothing had checked yet.
 */
async function paintEveryTab(): Promise<void> {
	const urls = await chatPages()
	const tabs = await chrome.tabs.query({}).catch(() => [])
	for (const tab of tabs) {
		if (tab.id === undefined) continue
		const readable = canCarryBridge(tab.url)
		const member = readable && inChat(tab.url, urls)
		await paintBadge(tab.id, { readable, live: false, member }, 'a fresh browser session')
	}
}

/** Tabs the badge was never able to paint from an event: the browser's own start. */
function paintOnStartup(): void {
	void paintEveryTab()
}

/**
 * A tab came into view: ask it what it is, and paint the answer.
 *
 * Asking rather than remembering is the whole design. A badge that was right before the
 * worker slept is still right afterwards, because the page is what was asked — and a tab
 * whose document changed is repainted the moment it is looked at.
 */
chrome.tabs.onActivated.addListener((info) => {
	void (async () => {
		const tab = await chrome.tabs.get(info.tabId).catch(() => undefined)
		await refreshBadge(info.tabId, tab?.url)
	})()
})

/**
 * The address each tab's badge was painted for, so one route change costs one repaint.
 *
 * A history-driven site can rewrite the address several times for one screen — a redirect that
 * normalises the path, a router that lands on `/index` and then on `/` — and each of those
 * would otherwise re-probe the page for the same answer.
 */
const paintedFor = new Map<number, string | null>()

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
	if (change.status === 'loading') {
		// A new document is arriving: it holds no script yet, whatever the old one answered.
		void paintBadge(
			tabId,
			{ readable: canCarryBridge(tab.url), live: false, member: false },
			'a new document is loading',
		)
		return
	}
	if (change.status === 'complete') {
		void (async () => {
			const url = tab.url
			if (!canCarryBridge(url)) {
				await paintBadge(
					tabId,
					{ readable: false, live: false, member: false },
					'a page the extension cannot read',
				)
				return
			}
			// The one case re-injection costs the user nothing: a permanent grant is already there,
			// so a page the chat can read stays connected across a navigation. A tab that only ever
			// had `activeTab` gives it up on navigation, which is why the badge then says orange.
			if (await hasHostAccess(url)) {
				const live = await ensureLiveBridge(tabId)
				const member = inChat(url, await chatPages())
				await paintBadge(
					tabId,
					{ readable: true, live, member },
					'this site is granted, so the page was connected again',
				)
				return
			}
			await refreshBadge(tabId, url)
		})()
		return
	}
	if (!change.url) return
	// A route change keeps the document — and the script — but it is a *different page*, so which
	// chat holds it can change where presence cannot. This is the case that made a tick look
	// right on a site with no page in the chat: the router moved, the script stayed.
	void (async () => {
		const key = documentKey(tab.url)
		if (paintedFor.get(tabId) === key) return
		paintedFor.set(tabId, key)
		await refreshBadge(tabId, tab.url)
	})()
})

chrome.tabs.onRemoved.addListener((tabId) => {
	paintedFor.delete(tabId)
})

/* ---------------------------------------------------------------- RPC handlers */

/** `chrome.search` is Chrome 87+/Edge only and missing in some forks. */
const SEARCH_DISPOSITIONS = new Set<SearchDisposition>(['CURRENT_TAB', 'NEW_TAB', 'NEW_WINDOW'])
const MAX_SEARCH_CHARS = 400

/** The tab this chat last searched in, so a second search reuses it. */
async function rememberedSearchTab(conversationId: string): Promise<number | undefined> {
	try {
		const stored = await chrome.storage.session.get(SEARCH_TABS_KEY)
		const id = readSearchTab(stored[SEARCH_TABS_KEY], conversationId)
		if (id === undefined) return undefined
		// A tab the user closed must not be navigated; `get` throws for it.
		await chrome.tabs.get(id)
		return id
	} catch {
		return undefined
	}
}

async function rememberSearchTab(conversationId: string, tabId: number): Promise<void> {
	try {
		const stored = await chrome.storage.session.get(SEARCH_TABS_KEY)
		const next = withSearchTab(stored[SEARCH_TABS_KEY], conversationId, tabId)
		await chrome.storage.session.set({ [SEARCH_TABS_KEY]: next })
	} catch {
		// Losing the hint only costs one extra tab.
	}
}

/**
 * Run a query through the user's default search engine.
 *
 * `chrome.search.query` only navigates: it resolves with `void` and never yields the
 * results. The tab it opened is found by diffing the tab list instead, so the panel can
 * offer to add that page; the model is still told nothing about it, because it cannot
 * read it and a URL in the tool result invites an answer from a page it never saw.
 *
 * A `NEW_TAB` search reuses the tab the previous search of **that chat** opened, because
 * one search per conversation is the normal case and a fresh tab each time litters the
 * window. Per chat, not per browser: navigating another chat's results tab would move it
 * out of the group it belongs to, and the chat that opened it would lose its page.
 * Reuse needs `CURRENT_TAB` — Chrome navigates the active tab — so the remembered tab is
 * activated first. `CURRENT_TAB` from the caller is left alone: that is the user's page.
 */
async function runSearch(text: string, disposition: SearchDisposition, conversationId: string): Promise<SearchResult> {
	const query = text.trim()
	if (!query) throw new AppError('invalid-request', 'A search needs some text to look up.')
	if (query.length > MAX_SEARCH_CHARS) {
		throw new AppError('invalid-request', `A search query is limited to ${MAX_SEARCH_CHARS} characters.`)
	}
	if (!SEARCH_DISPOSITIONS.has(disposition)) {
		throw new AppError('invalid-request', 'Unknown search disposition.')
	}

	const searchApi = (chrome as { search?: typeof chrome.search }).search
	if (!searchApi?.query) {
		throw new AppError('unsupported', 'This browser cannot search with the default search engine.')
	}

	const reusable = await rememberedSearchTab(conversationId)
	const plan = planSearch(disposition, reusable)
	if (plan.tabId !== undefined) {
		await chrome.tabs.update(plan.tabId, { active: true })
		await searchApi.query({ text: query, disposition: plan.disposition })
		// No new tab was opened, so there is nothing to diff: the reused tab is the answer.
		const url = await chrome.tabs.get(plan.tabId).then(
			(tab) => tab.url,
			() => undefined,
		)
		return { disposition, tabId: plan.tabId, url }
	}

	const before = await openTabIds()
	await searchApi.query({ text: query, disposition })
	const target = await searchTarget(before, disposition)
	if (disposition === 'NEW_TAB' && target.tabId !== undefined) {
		await rememberSearchTab(conversationId, target.tabId)
	}
	return { disposition, ...target }
}

async function openTabIds(): Promise<Set<number>> {
	const tabs = await chrome.tabs.query({}).catch(() => [])
	return new Set(tabs.map((tab) => tab.id).filter((id): id is number => id !== undefined))
}

/** How long the results tab is given to appear, and how often it is looked for. */
const SEARCH_TAB_TIMEOUT_MS = 3000
const SEARCH_TAB_POLL_MS = 80

/**
 * The tab the results landed in.
 *
 * `query()` resolves as the navigation *starts*, so a single `tabs.query()` right after it
 * can miss a tab that is not in the list yet — and the old code then fell back to "the
 * active tab", which is still the page the user was reading. That wrong tab is what the
 * card's add button pointed at, and capturing it looked like the search had finished
 * before the results even existed. So a new tab is polled for, and never guessed.
 */
async function searchTarget(
	before: Set<number>,
	disposition: SearchDisposition,
): Promise<{ tabId?: number; url?: string }> {
	const deadline = Date.now() + SEARCH_TAB_TIMEOUT_MS
	for (;;) {
		const tabs = await chrome.tabs.query({}).catch(() => [])
		// `CURRENT_TAB` reuses the page on screen, so there the active tab *is* the answer.
		const tab =
			disposition === 'CURRENT_TAB'
				? tabs.find((entry) => entry.active)
				: tabs.find((entry) => entry.id !== undefined && !before.has(entry.id))
		if (tab?.id !== undefined) return { tabId: tab.id, url: tab.url }
		if (Date.now() >= deadline) return {}
		await delay(SEARCH_TAB_POLL_MS)
	}
}

/** Same page, hash included: the exact address a card was told about. */
function sameUrl(current: string | undefined, target: string): boolean {
	return Boolean(current) && current === target
}

async function activateTab(tab: chrome.tabs.Tab): Promise<void> {
	if (tab.id === undefined) return
	try {
		await chrome.windows.update(tab.windowId, { focused: true })
	} catch {
		// The window may be gone; activating the tab still helps.
	}
	await chrome.tabs.update(tab.id, { active: true })
}

/**
 * Bring the page a card stands for back on screen.
 *
 * The hint is the tab it was captured from, which is only useful while that tab still
 * shows the page: Chrome reuses tab ids, and a page can be reached from any tab. Fall
 * back to any open tab showing it, and only then open a new one.
 *
 * The answer says whether a tab had to be opened, because that is the difference between
 * the user's own tab and the extension's: only the latter joins the chat's tab group.
 */
async function focusPage(tabId: number | undefined, url: string): Promise<FocusPageResult> {
	if (!/^https?:\/\//i.test(url)) {
		throw new AppError('invalid-request', 'Only http and https links can be opened.')
	}
	if (tabId !== undefined) {
		try {
			const tab = await chrome.tabs.get(tabId)
			if (sameUrl(tab.url, url) || sameDocument(tab.url, url)) {
				await activateTab(tab)
				return { tabId: tab.id, opened: false }
			}
		} catch {
			// The tab was closed; look for another one.
		}
	}

	const tabs = await chrome.tabs.query({}).catch(() => [])
	const match = tabs.find((tab) => sameUrl(tab.url, url)) ?? tabs.find((tab) => sameDocument(tab.url, url))
	if (match) {
		await activateTab(match)
		return { tabId: match.id, opened: false }
	}

	const created = await chrome.tabs.create({ url })
	return { tabId: created.id, opened: true }
}

/**
 * The open tab showing `url`, preferring the exact address over the same document.
 *
 * A page is read live by address rather than by tab id, because the panel keeps the address
 * and a tab can be closed and reopened between the capture and the question. The two
 * comparisons are the ones a card already uses, so "the same page" has one definition here.
 */
async function liveTabFor(url: string): Promise<number | undefined> {
	const tabs = await chrome.tabs.query({}).catch(() => [])
	const match = tabs.find((tab) => sameUrl(tab.url, url)) ?? tabs.find((tab) => sameDocument(tab.url, url))
	return match?.id
}

/**
 * Read a page as it is now, through the bridge in its tab.
 *
 * The answer is the same `InjectResult` a capture gets, because the bridge runs the same
 * extractor and the panel converts it the same way. Reading is the only thing this does: it
 * writes nothing, adds no page, and asks for no permission — messaging a script we put in
 * the document needs none. A page with no bridge is `live: false`, which the caller turns
 * into the capture plus a line saying why.
 */
async function readLive(url: string): Promise<{ live: boolean; result?: InjectResult }> {
	const tabId = await liveTabFor(url)
	if (tabId === undefined) return { live: false }
	const result = await askLive<InjectResult>(liveRequest('live.extract'), tabId)
	if (!result?.url) return { live: false }
	return { live: true, result }
}

async function handleRequest(request: BackgroundRequest): Promise<unknown> {
	switch (request.type) {
		case 'page.pending':
			return { pages: await takePendingPageAdds() }
		case 'prompt.pending':
			return { prompt: await takePendingOmniboxPrompt() }
		case 'page.focus':
			return focusPage(request.tabId, request.url)
		case 'tab.info':
			return readTabInfo(request.tabId)
		case 'tabs.list': {
			// `/proc/tabs` in the harness document. The same mapping the panel's own store uses,
			// so a tab cannot read one way in a panel and another in a file the model compares
			// between two reads.
			const tabs = await chrome.tabs.query({})
			return describeOpenTabs(tabs)
		}
		case 'tab.extract':
			return runExtraction(request.tabId, 'page')
		case 'tab.live.install': {
			const info = await readTabInfo(request.tabId)
			const live = await ensureLiveBridge(info.id)
			if (request.urls) await rememberChatPages(request.urls)
			// The panel asked because it just captured this page, so the badge can be painted
			// from what the injection returned rather than from a second question.
			await paintBadge(
				info.id,
				{ readable: true, live, member: inChat(info.url, await chatPages()) },
				live ? 'the capture connected the page' : 'the page refused the bridge',
			)
			return { live, url: info.url, title: info.title }
		}
		case 'tab.live.refresh': {
			// The panel asks for this on every tab event and every page add/remove, so the badge
			// follows the page even if the worker's own event was missed while it was asleep — and
			// it carries the chat's pages, because membership is the panel's fact to state.
			if (request.urls) await rememberChatPages(request.urls)
			const tab =
				request.tabId === undefined
					? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
					: await chrome.tabs.get(request.tabId).catch(() => undefined)
			if (tab?.id === undefined) return { live: false }
			const readable = canCarryBridge(tab.url)
			const live = readable && (await probeBridge(tab.id, tab.url))
			await paintBadge(
				tab.id,
				{ readable, live, member: inChat(tab.url, await chatPages()) },
				'the panel refreshed it',
			)
			return { live }
		}
		case 'tab.live.state': {
			const tabId = await liveTabFor(request.url)
			return { live: tabId !== undefined && (await probeBridge(tabId, request.url)) }
		}
		case 'tab.live.read':
			return readLive(request.url)
		case 'tab.selection': {
			const result = await runExtraction(request.tabId, 'selection')
			return { text: result.selection }
		}
		case 'tab.open': {
			const url = request.url
			if (!/^https?:\/\//i.test(url)) {
				throw new AppError('invalid-request', 'Only http and https links can be opened.')
			}
			if (request.newWindow) {
				const created = await chrome.windows.create({ url, focused: true })
				return { tabId: created?.tabs?.[0]?.id }
			}
			const tab = await chrome.tabs.create({ url })
			return { tabId: tab.id }
		}
		case 'search.query':
			return runSearch(request.text, request.disposition, request.conversationId)
		case 'harness.ensure':
			return harnessStatus()
		case 'storage.session.get':
		case 'storage.session.set':
		case 'storage.session.remove':
		case 'storage.session.entries':
			return handleSessionRequest(request)
		case 'permissions.has': {
			// The harness has no `chrome.permissions`, and a page read is gated on whether the origin
			// is already granted — asking here is what keeps that decision in the browser's answer
			// rather than in a copy of it.
			if (!chrome.permissions?.contains) return { granted: false }
			return { granted: await chrome.permissions.contains({ origins: request.origins }) }
		}
		default:
			throw new AppError('invalid-request', 'Unknown request.')
	}
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (!isRpcEnvelope(message)) return false
	log('rpc', message.request.type)
	void handleRequest(message.request)
		.then((value): BackgroundResponse => ({ ok: true, value }))
		.catch((error): BackgroundResponse => {
			const appError = toAppError(error)
			console.warn('[lbai] rpc failed', message.request.type, appError.kind, appError.message)
			return { ok: false, error: { kind: appError.kind, message: appError.message } }
		})
		.then(sendResponse)
	return true
})

/* ---------------------------------------------------------------- action + menus */

/**
 * Rebuild both menus. `removeAll` first because the items outlive a worker restart, and
 * the descriptor list is replayed rather than hand-created: the labels and the parent
 * wiring are asserted in `menus.test.ts`.
 *
 * There is no "Open chat" item: the toolbar button adds the page on screen and opens the
 * panel with it, which is the same job done with one gesture.
 */
function createMenus(): void {
	chrome.contextMenus.removeAll(() => {
		for (const item of CONTEXT_MENU_ITEMS) chrome.contextMenus.create(item)
	})
}

/**
 * Convert a tab and show it as markdown, in a tab of its own.
 *
 * The viewer page does the conversion, because the worker has no DOM to parse the page with
 * in; the tab id is all it needs, and the click that reached here already granted
 * `activeTab` for that very tab. The opener keeps the new tab beside the page it came
 * from, and a browser that refuses it still gets the tab.
 */
async function openMarkdownView(tabId: number): Promise<void> {
	const url = chrome.runtime.getURL(markdownViewPath(tabId))
	try {
		await chrome.tabs.create({ url, openerTabId: tabId, active: true })
	} catch (error) {
		console.warn('[lbai] could not open the markdown view beside its tab', error)
		try {
			await chrome.tabs.create({ url, active: true })
		} catch (fallbackError) {
			console.error('[lbai] could not open the markdown view', fallbackError)
		}
	}
}

chrome.runtime.onInstalled.addListener((details) => {
	log('installed', details.reason, chrome.runtime.getManifest().version)
	// The build that is running now arrived at this moment, which is what dates `/proc/version`
	// and everything else that ships with it.
	void ensureInstallStamp()
	createMenus()
	void ensureToolbarAddsPage()
	// The run host outlives every panel, so it is started once per install and kept. An update
	// also replaces the scripts the previous build left in a page, which the sweep repaints.
	void ensureHarness()
	void ensureHarnessWatchdog()
	paintOnStartup()
})
chrome.runtime.onStartup.addListener(() => {
	log('browser startup')
	// The one event that knows the browser started: a later worker start does not.
	void recordSessionStart()
	createMenus()
	void ensureToolbarAddsPage()
	// Offscreen documents do not survive a browser quit, so the host is started again here.
	void ensureHarness()
	void ensureHarnessWatchdog()
	paintOnStartup()
})

/**
 * The watchdog, on the alarm it registered.
 *
 * `alarms` is the only scheduling API a service worker has: an alarm wakes the worker even after
 * Chrome killed it, which a `setTimeout` cannot. The name is checked rather than assumed, because
 * the listener is global and a later alarm would arrive here too.
 */
chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name !== HARNESS_ALARM) return
	void runHarnessWatchdog()
})

// The action has no `default_popup`, so a click reaches this listener instead. It is
// registered before the toolbar behaviour is set, so the very first click of a session
// already has somewhere to go.
chrome.action.onClicked.addListener(addFromToolbar)

chrome.contextMenus.onClicked.addListener((info, tab) => {
	log('menu click', info.menuItemId, tab?.id)
	if (tab?.id === undefined) return

	if (info.menuItemId === MENU_MARKDOWN) {
		void openMarkdownView(tab.id)
		return
	}
	if (info.menuItemId !== MENU_ADD) return

	// The page is always added, so the item's title is literally true; a selection only
	// adds a quote of the passage on top of it.
	const text = info.selectionText?.trim() ?? ''
	addFromMenu(
		tab.id,
		tab.windowId,
		text ? { text, url: info.pageUrl ?? tab.url ?? '', title: tab.title ?? '' } : undefined,
	)
})

/* ------------------------------------------------------------------- bootstrap */

// Runs on every worker start, so a profile that still carries the old behavior is
// repaired even before the next install/startup event.
log('worker started')
void ensureToolbarAddsPage()
// Cheap and guarded by `alarms.get`, so a worker woken for any reason repairs a missing alarm
// rather than waiting for the next browser start.
void ensureHarnessWatchdog()
ensureOmniboxSuggestion()
