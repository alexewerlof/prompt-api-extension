import { AppError, toAppError } from '../providers/errors'
import { getChrome, hasBackgroundWorker } from '../platform/chrome'
import type { OmniboxPrompt } from '../core/omnibox'
import {
	EVENT_FLAG,
	RPC_FLAG,
	type BackgroundRequest,
	type FocusPageResult,
	type PendingPageAdd,
	type TabInfo,
} from './protocol'

const TIMEOUT_MS = 20_000

/**
 * Send a typed request to the background service worker and unwrap the result.
 *
 * Unlike the previous `MessageClient`, failures keep their `AppError.kind` and the call
 * times out instead of hanging forever when the service worker is gone.
 *
 * A missing worker stays a failure here, because an action that needs one — opening a tab,
 * capturing a page, focusing a page — has nothing sensible to do without it. Only the two
 * boot-time drains answer `[]`/`null` instead, and they ask `hasBackgroundWorker()` themselves.
 */
export async function callBackground(request: BackgroundRequest): Promise<unknown> {
	const chromeApi = getChrome()
	if (!chromeApi?.runtime?.sendMessage) {
		throw new AppError('unsupported', 'The extension background service is not available.')
	}

	const message = { [RPC_FLAG]: true, request }
	let response: unknown
	try {
		response = await withTimeout(
			chromeApi.runtime.sendMessage(message) as Promise<unknown>,
			TIMEOUT_MS,
			'The extension background service did not answer.',
		)
	} catch (error) {
		throw toAppError(error)
	}

	if (typeof response !== 'object' || response === null) {
		throw new AppError('network', 'The extension background service returned an empty response.')
	}
	const envelope = response as { ok: boolean; value?: unknown; error?: { kind: string; message: string } }
	if (!envelope.ok) {
		throw new AppError(
			(envelope.error?.kind as AppError['kind']) ?? 'unknown',
			envelope.error?.message ?? 'Background request failed.',
		)
	}
	return envelope.value
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new AppError('network', message)), ms)
		promise.then(
			(value) => {
				clearTimeout(timer)
				resolve(value)
			},
			(error) => {
				clearTimeout(timer)
				reject(error)
			},
		)
	})
}

/**
 * Take the tabs the user asked to add from the context menu.
 *
 * The background answers from memory, but a panel opened by a fresh worker can start
 * before the menu handler has finished, so give it a few short retries.
 *
 * With no worker there is nothing to hand over and nothing to retry: a plain page has no
 * context menu and no toolbar button, so "no tabs queued" is the truth rather than a
 * failure. The drain is awaited during boot, and throwing there would cost the panel a
 * chat it could otherwise open.
 */
export async function takePendingPages(attempts = 3, delayMs = 120): Promise<PendingPageAdd[]> {
	if (!hasBackgroundWorker()) return []
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		const value = (await callBackground({ type: 'page.pending' })) as { pages: PendingPageAdd[] }
		if (value.pages.length > 0) return value.pages
		if (attempt < attempts - 1) {
			await new Promise((resolve) => setTimeout(resolve, delayMs))
		}
	}
	return []
}

/**
 * Take the prompt accepted in the address bar, if the worker still holds one.
 *
 * Retried like the page tabs: this panel may be the one the omnibox just opened, and it
 * can reach this point a few milliseconds before the worker has stored the entry. A
 * panel that was already open gets an event instead, which is only a nudge — whichever
 * path lands first takes the entry and the other finds it gone.
 *
 * Empty without a worker, for the same reason as `takePendingPages`: there is no address
 * bar keyword to type, and this call sits on the boot path.
 */
export async function takePendingOmniboxPrompt(attempts = 3, delayMs = 120): Promise<OmniboxPrompt | null> {
	if (!hasBackgroundWorker()) return null
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		const value = (await callBackground({ type: 'prompt.pending' })) as { prompt: OmniboxPrompt | null }
		if (value.prompt) return value.prompt
		if (attempt < attempts - 1) {
			await new Promise((resolve) => setTimeout(resolve, delayMs))
		}
	}
	return null
}

/** Bring the page behind a card back on screen, reopening it when its tab is gone. */
export async function focusPage(tabId: number | undefined, url: string): Promise<FocusPageResult> {
	return (await callBackground({ type: 'page.focus', tabId, url })) as FocusPageResult
}

export async function getTabInfo(tabId?: number): Promise<TabInfo> {
	return (await callBackground({ type: 'tab.info', tabId })) as TabInfo
}

export async function extractTab(tabId?: number) {
	return (await callBackground({ type: 'tab.extract', tabId })) as import('./extract/inject/types').InjectResult
}

export async function getTabSelection(tabId?: number): Promise<string> {
	const value = (await callBackground({ type: 'tab.selection', tabId })) as { text: string }
	return value.text
}

export async function openUrl(url: string, newWindow = false): Promise<{ tabId?: number }> {
	return (await callBackground({ type: 'tab.open', url, newWindow })) as { tabId?: number }
}

/**
 * Search with the user's default search engine. The API returns no text, only the tab the
 * results opened in — which is best effort, so read that tab again before capturing it.
 *
 * The chat id goes with the call because Chrome can only reuse the tab of the *same*
 * chat's earlier search: a shared results tab would be navigated out from under it.
 */
export async function searchWeb(
	text: string,
	disposition: import('./protocol').SearchDisposition = 'NEW_TAB',
	conversationId: string,
): Promise<import('./protocol').SearchResult> {
	return (await callBackground({
		type: 'search.query',
		text,
		disposition,
		conversationId,
	})) as import('./protocol').SearchResult
}

/**
 * Put the live bridge into a tab, so the page can be read again without another gesture.
 *
 * Called after a capture: the add already had the grant, and the page it captured is the one
 * the user will ask about next. A failure is not an add failure — the page is in the chat
 * either way, and a page that could not be bridged is a page that needs another click.
 */
export async function installPageBridge(tabId: number, urls?: string[]): Promise<boolean> {
	if (!hasBackgroundWorker()) return false
	const state = (await callBackground({ type: 'tab.live.install', tabId, urls })) as { live: boolean }
	return state.live
}

/** Whether the page at `url` answers a live message right now. */
export async function pageIsLive(url: string): Promise<boolean> {
	if (!hasBackgroundWorker()) return false
	const state = (await callBackground({ type: 'tab.live.state', url })) as { live: boolean }
	return state.live
}

/**
 * Ask the worker to re-read one tab's badge — the tab on screen when `tabId` is omitted.
 *
 * `urls` is the chat the panel is showing. Membership is the panel's fact, so it is stated
 * with every request rather than inferred by a worker that cannot see the open chat; the
 * worker keeps the list so a badge painted after it slept still knows which symbol to use.
 *
 * The panel calls this on the tab events it already tracks and whenever its page list changes.
 * Two surfaces reacting to the same event sounds redundant, but they answer different
 * questions: the worker owns the badge, and the panel owns "which page am I on".
 */
export async function refreshTabBadge(tabId?: number, urls?: string[]): Promise<boolean> {
	if (!hasBackgroundWorker()) return false
	const state = (await callBackground({ type: 'tab.live.refresh', tabId, urls })) as { live: boolean }
	return state.live
}

/** Read the page at `url` as it is now, through the bridge its tab holds. */
export async function readLiveTab(url: string): Promise<import('./extract/inject/types').InjectResult | null> {
	if (!hasBackgroundWorker()) return null
	const answer = (await callBackground({ type: 'tab.live.read', url })) as {
		live: boolean
		result?: import('./extract/inject/types').InjectResult
	}
	return answer.live ? (answer.result ?? null) : null
}

/** Subscribe to background events (page adds, context-menu selections). */
export function onBackgroundEvent(listener: (event: import('./protocol').BackgroundEvent) => void): () => void {
	const chromeApi = getChrome()
	if (!chromeApi?.runtime?.onMessage) return () => {}
	const handler = (message: unknown) => {
		if (typeof message !== 'object' || message === null) return false
		const envelope = message as Record<string, unknown>
		if (envelope[EVENT_FLAG] !== true) return false
		listener((envelope as unknown as { event: import('./protocol').BackgroundEvent }).event)
		return false
	}
	chromeApi.runtime.onMessage.addListener(handler)
	return () => chromeApi.runtime.onMessage.removeListener(handler)
}
