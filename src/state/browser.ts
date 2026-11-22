import type { CapturedPage, PageSource } from '../core/types'
import type { OmniboxPrompt } from '../core/omnibox'
import { Store } from '../core/store'
import {
	callBackground,
	extractTab,
	focusPage as focusPageInBrowser,
	getTabInfo,
	installPageBridge,
	onBackgroundEvent,
	pageIsLive as pageIsLiveInBrowser,
	readLiveTab,
	refreshTabBadge as refreshTabBadgeInBrowser,
	takePendingOmniboxPrompt,
	takePendingPages,
} from '../browser/client'
import { processExtraction } from '../browser/extract/pipeline'
import type { TabAttachment } from '../browser/tools'
import type { PendingPageAdd, TabInfo } from '../browser/protocol'
import type { TabEntry } from './fs/context'
import { describeOpenTabs } from '../vfs/proc/tabs'
import { isPaste } from '../core/paste'
import { RUN_PAUSE_TIMEOUT_MS } from '../core/run-pause'
import { isHttpUrl } from '../core/util'
import { getChrome } from '../platform/chrome'
import { pagesStore } from './pages'
import { groupConversationTab } from './tab-group'

/**
 * The tab the panel is looking at — what the composer's add button would capture.
 *
 * Tracked here rather than asked for on each click: the click has to know which origin
 * it is asking access for, and a round trip to the worker would put another `await`
 * before the grant is requested.
 */
export const activeTabStore = new Store<TabInfo | null>(null)

/** A tab worth offering to add: a real page, with the metadata the chip shows. */
function readableTab(tab: chrome.tabs.Tab): TabInfo | null {
	if (tab.id === undefined || !isHttpUrl(tab.url)) return null
	return {
		id: tab.id,
		windowId: tab.windowId,
		url: tab.url,
		title: tab.title || tab.url,
		faviconUrl: tab.favIconUrl,
	}
}

/** One row of the tab list `/proc/tabs` renders: metadata only, never page content. */
export type OpenTab = TabEntry

/**
 * Every readable tab, in id order.
 *
 * The `tabs` permission carries all of this and no content, which is exactly what a `/proc`-style
 * listing may show: which pages are open, in what order, and which one the user has in front is
 * context a model can act on ("the user has the pricing page in another tab"), while the text of
 * a page still needs an attach.
 */
export const openTabsStore = new Store<OpenTab[]>([])

export async function refreshOpenTabs(): Promise<OpenTab[]> {
	const chromeApi = getChrome()
	if (!chromeApi?.tabs?.query) {
		openTabsStore.set([])
		return []
	}
	try {
		// One mapper (`describeOpenTabs`), because `/proc/tabs` is a file the model compares
		// between two reads: a tab that reads one way in the panel and another in the harness would
		// be two answers to "which pages are open".
		const open = describeOpenTabs(await chromeApi.tabs.query({}))
		openTabsStore.set(open)
		return open
	} catch {
		openTabsStore.set([])
		return []
	}
}

/**
 * Refresh `openTabsStore` through the worker, for the one document that cannot read tabs.
 *
 * The harness has only `chrome.runtime`, so `/proc/tabs` — the listing that costs no permission
 * and no grant — would otherwise be an empty directory in the document that runs the model. The
 * worker answers with the same records this file builds, through the same mapper
 * (`describeOpenTabs`), so a tab cannot read one way here and another there.
 *
 * Never throws: `/proc` is diagnostic context, and a worker that cannot answer leaves the last
 * known list rather than failing the command that asked for it.
 */
export async function refreshOpenTabsRemotely(): Promise<OpenTab[]> {
	try {
		const tabs = (await callBackground({ type: 'tabs.list' })) as OpenTab[]
		openTabsStore.set(tabs)
		return tabs
	} catch (error) {
		console.debug('[lbai] could not read the open tabs from the worker', error)
		return openTabsStore.get()
	}
}

/**
 * Read the tab on screen now, and keep `activeTabStore` on it.
 *
 * The panel is an extension page, so `chrome.tabs` answers here directly, and the `tabs`
 * permission already carries the URL, title and favicon — no worker round trip and no
 * prompt. Never throws: a tab that cannot be read is simply no tab.
 */
export async function refreshActiveTab(): Promise<TabInfo | null> {
	const chromeApi = getChrome()
	if (!chromeApi?.tabs?.query) return null
	try {
		const [tab] = await chromeApi.tabs.query({ active: true, currentWindow: true })
		const info = tab ? readableTab(tab) : null
		activeTabStore.set(info)
		return info
	} catch {
		activeTabStore.set(null)
		return null
	}
}

/**
 * Keep `activeTabStore` on the tab on screen, and the `/proc/tabs` list on the tabs that exist.
 *
 * Tab events only. The store is what the composer labels its add button with, while a
 * prompt reads the tab for itself at submit, so a store that is a moment behind can never
 * describe the wrong page in a request. Returns an unsubscribe function.
 */
export function initActiveTabTracking(): () => void {
	const chromeApi = getChrome()
	if (!chromeApi?.tabs?.query) return () => {}

	const onActivated = () => {
		void refreshActiveTab()
		// `active` and the tab's `lastAccessed` are both decided by this event.
		void refreshOpenTabs()
		// The badge describes the tab on screen, so the surface that switched to it repaints it.
		void refreshTabBadge()
	}
	// A tab keeps its id across a navigation but changes the origin the add button asks
	// access for, so both the new URL and the end of the load re-read it. The end of the load
	// is also what turns `status` from `loading` into `complete`, which is the only moment a
	// `/proc/tabs` read would still say `loading` for a page that is already readable.
	const onUpdated = (_tabId: number, info: { url?: string; status?: string }) => {
		if (info.url || info.status === 'complete') void refreshActiveTab()
		if (info.status === 'complete') {
			void refreshOpenTabs()
			// A load that just finished is the moment a badge can be out of date.
			void refreshTabBadge()
			return
		}
		// A route change keeps the document and the script, but it is a different page — so which
		// chat holds it can change where presence cannot. Asking the worker is what turns that into
		// a repaint; the worker remembers the address it last painted, so one move costs one paint.
		if (info.url) void refreshTabBadge()
	}
	// The list `/proc/tabs` renders has to follow tabs opening and closing, or a model that
	// reads it would work from the set that existed when the panel booted.
	const onTabListChanged = () => void refreshOpenTabs()

	void refreshActiveTab()
	void refreshOpenTabs()
	// A panel that opens on a stale tick corrects it before the user reads it.
	void refreshTabBadge()
	chromeApi.tabs.onActivated?.addListener(onActivated)
	chromeApi.tabs.onUpdated?.addListener(onUpdated)
	chromeApi.tabs.onCreated?.addListener(onTabListChanged)
	chromeApi.tabs.onRemoved?.addListener(onTabListChanged)
	chromeApi.windows?.onFocusChanged?.addListener(onActivated)

	return () => {
		chromeApi.tabs.onActivated?.removeListener(onActivated)
		chromeApi.tabs.onUpdated?.removeListener(onUpdated)
		chromeApi.tabs.onCreated?.removeListener(onTabListChanged)
		chromeApi.tabs.onRemoved?.removeListener(onTabListChanged)
		chromeApi.windows?.onFocusChanged?.removeListener(onActivated)
	}
}

/**
 * Tab a tool opened, by tool call id.
 *
 * Deliberately not part of the tool result: the model cannot read that tab yet, and a URL
 * in the result invites an answer from a page it never saw. The card is the only reader,
 * and all it needs is the tab id.
 */
export const toolTabsStore = new Store<ReadonlyMap<string, number>>(new Map())

export function recordToolTab(toolCallId: string, tabId: number): void {
	toolTabsStore.set(new Map(toolTabsStore.get()).set(toolCallId, tabId))
}

/**
 * How a tool's tab becomes a page in the chat, bound at boot.
 *
 * The work itself lives in `bootstrap` (it needs the model check, the access grant and
 * the page store), but `chat` builds the tool context and `bootstrap` already imports
 * `chat`, so the handler is handed over here instead of imported from there.
 */
type TabAttachHandler = (tabId: number, signal?: AbortSignal, source?: PageSource) => Promise<TabAttachment>

let tabAttachHandler: TabAttachHandler | null = null

export function bindTabAttach(handler: TabAttachHandler): void {
	tabAttachHandler = handler
}

/** Add the tab a tool opened to the chat, waiting for the user's answer. */
export function attachTabForTool(tabId: number, signal?: AbortSignal, source?: PageSource): Promise<TabAttachment> {
	if (!tabAttachHandler) return Promise.resolve({ attached: false, reason: 'The panel is still starting up.' })
	return tabAttachHandler(tabId, signal, source)
}

/**
 * How the page-access question is withdrawn, bound at boot.
 *
 * The box asks about a page of *one* chat — "replace p1, or add a copy?" — so a chat switch
 * makes the question meaningless: `p1` names a page of a conversation the panel is no longer
 * showing, and the actions would act on it. The same cycle as the tab attach above applies
 * (`bootstrap` imports `chat`), so the handler is handed over instead of imported.
 */
type PageAccessDismissHandler = () => Promise<void>

let pageAccessDismissHandler: PageAccessDismissHandler | null = null

export function bindPageAccessDismiss(handler: PageAccessDismissHandler): void {
	pageAccessDismissHandler = handler
}

/**
 * Withdraw the page-access question, because the chat it was about is gone.
 *
 * `cancelPageAccess` does the whole job — closes the box, takes back the address-bar chip and
 * settles a tool that was parked on the answer — so this is the same decision as pressing
 * Cancel, which is what the user would have to do by hand otherwise. Never throws: a question
 * that could not be withdrawn must not stop a chat from opening.
 */
export async function dismissPageAccess(): Promise<void> {
	if (!pageAccessDismissHandler) return
	try {
		await pageAccessDismissHandler()
	} catch (error) {
		// Withdrawing a question is housekeeping, and the chat it was about is already gone.
		console.debug('[lbai] could not withdraw the page request', error)
	}
}

/** How long a tool-opened tab gets to finish loading before it is read anyway. */
const TAB_LOAD_TIMEOUT_MS = 10_000

/**
 * Wait for `tabId` to finish loading.
 *
 * A search returns the moment the navigation starts, so the page a tool just opened is
 * usually still blank or half-built when the tool runs. Capturing then would freeze an
 * empty outline and whatever text had arrived, which reads as "the results were not
 * there" even though they were a moment away.
 */
export function waitForTabLoad(tabId: number, timeoutMs = TAB_LOAD_TIMEOUT_MS): Promise<void> {
	const chromeApi = getChrome()
	if (!chromeApi?.tabs?.get) return Promise.resolve()
	return new Promise<void>((resolve) => {
		let settled = false
		const finish = () => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			chromeApi.tabs?.onUpdated?.removeListener(onUpdated)
			resolve()
		}
		const onUpdated = (updatedId: number, info: { status?: string }) => {
			if (updatedId === tabId && info.status === 'complete') finish()
		}
		const timer = setTimeout(finish, timeoutMs)
		chromeApi.tabs?.onUpdated?.addListener(onUpdated)
		// It may already have finished before this listener existed, so look once as well.
		void chromeApi.tabs?.get(tabId).then(
			(tab) => {
				if (tab?.status === 'complete') finish()
				if (tab?.discarded) finish()
			},
			// A tab that cannot be read yet is not worth waiting on; extraction reports it.
			() => finish(),
		)
	})
}

export interface PendingApproval {
	id: string
	toolName: string
	input: unknown
	resolve: (approved: boolean) => void
}

export const approvalsStore = new Store<PendingApproval[]>([])

export function requestApproval(
	toolCallId: string,
	toolName: string,
	input: unknown,
	signal?: AbortSignal,
): Promise<boolean> {
	if (signal?.aborted) return Promise.resolve(false)
	return new Promise<boolean>((resolve) => {
		/** Settled exactly once, by the user, a Stop or the deadline. */
		const state: { done: boolean; timer?: ReturnType<typeof setTimeout> } = { done: false }
		const settle = (approved: boolean) => {
			if (state.done) return
			state.done = true
			clearTimeout(state.timer)
			approvalsStore.set((current) => current.filter((entry) => entry.id !== toolCallId))
			resolve(approved)
		}
		// A pause has a deadline (`core/run-pause.ts`): an approval nobody answers resolves as a
		// denial, because a run parked for a day is indistinguishable from a hang. The denial is
		// the actionable outcome — the model is told the tool did not run and can carry on.
		state.timer = setTimeout(() => settle(false), RUN_PAUSE_TIMEOUT_MS)
		approvalsStore.set((current) => [
			...current.filter((entry) => entry.id !== toolCallId),
			{ id: toolCallId, toolName, input, resolve: settle },
		])
		signal?.addEventListener('abort', () => settle(false), { once: true })
	})
}

export function resolveApproval(toolCallId: string, approved: boolean): void {
	const entry = approvalsStore.get().find((candidate) => candidate.id === toolCallId)
	entry?.resolve(approved)
}

/** Extract a tab into a page, throwing a typed error on failure. */
export async function extractPage(
	tabId?: number,
	/** Metadata already fetched by the caller, to save a second `tab.info` round trip. */
	known?: TabInfo,
): Promise<{ page: CapturedPage; info: TabInfo }> {
	const info = known ?? (await getTabInfo(tabId))
	const result = await extractTab(info.id)
	const page = processExtraction(result)
	// The worker's tab metadata is fresher than the page's own: a page may carry no
	// favicon link, and a title-less tab still has one.
	if (!page.faviconUrl) page.faviconUrl = info.faviconUrl
	if (!page.title) page.title = info.title
	return { page, info }
}

/** Tabs the user added from the context menu or the toolbar while the panel was not listening. */
export function takePendingPageTabs(): Promise<PendingPageAdd[]> {
	return takePendingPages()
}

/** The prompt accepted in the address bar, if the worker still holds one. */
export function takeOmniboxPrompt(attempts?: number): Promise<OmniboxPrompt | null> {
	return takePendingOmniboxPrompt(attempts)
}

/**
 * The page on screen, read on demand rather than from `activeTabStore`.
 *
 * A live file needs the tab as it is *when the file is read*, and two surfaces ask: the panel,
 * whose store is already tracking events, and the explorer, which never calls
 * `initActiveTabTracking` at all. Asking the browser directly is the one answer both can use.
 */
export async function currentPageTab(): Promise<TabInfo | null> {
	const chromeApi = getChrome()
	if (!chromeApi?.tabs?.query) return null
	try {
		const [tab] = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true })
		return tab ? readableTab(tab) : null
	} catch {
		return null
	}
}

/** Tab metadata (title, URL, favicon) without extracting the page. */
export function readTabInfo(tabId?: number): Promise<TabInfo> {
	return getTabInfo(tabId)
}

/**
 * Leave the live bridge in a tab, so the page can be read again without another gesture.
 *
 * Never throws and never fails an add: the page is in the chat either way, and a page whose
 * bridge did not take is a page whose answer has to come from another click. The badge of
 * that tab is painted by the worker as part of the same call.
 */
export async function connectLiveBridge(tabId: number): Promise<boolean> {
	try {
		return await installPageBridge(tabId, chatPageUrls())
	} catch (error) {
		// A page the extension may not script, or one that navigated mid-injection: the capture
		// already happened and a later read just needs another click. Expected, not a defect.
		console.debug('[lbai] could not leave the live bridge in the page', error)
		return false
	}
}

/** Whether the page at `url` answers the chat right now. */
export async function pageIsLive(url: string): Promise<boolean> {
	try {
		return await pageIsLiveInBrowser(url)
	} catch {
		return false
	}
}

/**
 * Refresh the toolbar badge for the tab on screen.
 *
 * Called from the tab events the panel already tracks and whenever the chat's pages change,
 * because the badge is what a reader consults before pressing the icon — and the panel is the
 * surface that knows both which tab that is and which pages the chat holds. The list goes
 * with every call: membership is the panel's fact, and a worker that slept cannot see the open
 * chat.
 *
 * Never throws: a badge that could not be painted is not a reason to break tab tracking.
 */
export async function refreshTabBadge(tabId?: number): Promise<void> {
	try {
		await refreshTabBadgeInBrowser(tabId, chatPageUrls())
	} catch (error) {
		// A badge is cosmetic and a tab can close between two events, so this is routine. Below
		// `warn`, because `chrome://extensions` → Errors lists warnings as extension defects.
		console.debug('[lbai] could not refresh the toolbar badge', error)
	}
}

/**
 * The addresses of the pages in the chat on screen.
 *
 * Read from `pagesStore` rather than kept in a second list: a page is removed from the chat by
 * one action, and a copy of the addresses would be the thing that goes stale. A paste has no
 * address, so it contributes nothing.
 */
function chatPageUrls(): string[] {
	return pagesStore
		.get()
		.filter((page) => !isPaste(page))
		.map((page) => page.url)
}

/**
 * Keep the badge on the chat, not only on the tab.
 *
 * Adding, removing and switching the open chat all change which pages the chat holds without
 * any tab event to hang the repaint on. Subscribing to the store is the one place that catches
 * all three, which is why it is not scattered through the add and remove paths.
 */
export function initBadgeMembership(): () => void {
	const unsubscribe = pagesStore.subscribe(() => void refreshTabBadge())
	return unsubscribe
}

/**
 * The page at `url` as it is now, or nothing when its tab is gone.
 *
 * Converted exactly as a capture is — `processExtraction` is the same call `extractPage`
 * makes — so the text the model reads at `/live/p1.md` and the text in p1's block are two
 * moments of one document, not two renderings of it.
 */
export async function readLivePage(url: string): Promise<{ page: CapturedPage; readAt: number } | null> {
	try {
		const result = await readLiveTab(url)
		if (!result) return null
		return { page: processExtraction(result), readAt: Date.now() }
	} catch (error) {
		// The tab navigated or closed between the question and the read, which is the race the file
		// exists to survive: the caller falls back to the frozen capture. Not a defect.
		console.debug('[lbai] could not read the page as it is now', error)
		return null
	}
}

/**
 * Bring the page behind a card back on screen, reopening when its tab is gone.
 *
 * A tab that had to be opened is the extension's, so it joins the chat's tab group; a tab
 * that already showed the page is the user's own and is only brought forward.
 *
 * Never rejects: the card's click is `void`ed, and a panel with no service worker to ask would
 * otherwise report an unhandled rejection for a convenience that cannot be provided anyway.
 * The page is still readable through the shell, which is what the card is for.
 */
export async function focusPage(tabId: number | undefined, url: string, conversationId?: string): Promise<void> {
	try {
		const result = await focusPageInBrowser(tabId, url)
		if (result.opened && result.tabId !== undefined && conversationId) {
			void groupConversationTab(result.tabId, conversationId)
		}
	} catch (error) {
		// A convenience that could not be provided: the page is still readable through the shell.
		console.debug('[lbai] could not bring the page back on screen', error)
	}
}

export interface BrowserEventHandlers {
	/**
	 * A nudge, not the page itself: the worker queues the tab *and* broadcasts it, so the
	 * queue is the single source of truth. Adding from the event as well would add the
	 * same page twice when both paths land.
	 */
	onPageAdd: () => void
	/** Selected text, and the tab it came from, because the page is captured too. */
	onSelection: (text: string, tabId: number) => void
	/**
	 * A nudge too: the prompt lives in the worker, and an open panel drains it with
	 * `takeOmniboxPrompt`. Sending it in the event would deliver it twice when the boot
	 * drain lands at the same moment.
	 */
	onPromptAdd: () => void
}

/** Wire background events into the app. Returns an unsubscribe function. */
export function initBrowserEvents(handlers: BrowserEventHandlers): () => void {
	return onBackgroundEvent((event) => {
		switch (event.type) {
			case 'page.add':
				handlers.onPageAdd()
				break
			case 'prompt.add':
				handlers.onPromptAdd()
				break
			case 'selection.add':
				handlers.onSelection(event.text, event.tabId)
				break
		}
	})
}
