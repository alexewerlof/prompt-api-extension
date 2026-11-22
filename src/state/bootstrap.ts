import {
	appendPage,
	clearSiteAccessPause,
	conversationStore,
	ensureChatId,
	flushPersistence,
	newChat,
	noteSiteAccessPause,
	refreshContext,
	restoreLastConversation,
	setModel,
	submitPrompt,
} from './chat'
import { addPageBusyStore, addPageProblemStore, quoteSelection, setDraft } from './composer'
import {
	activeTabStore,
	bindPageAccessDismiss,
	bindTabAttach,
	connectLiveBridge,
	extractPage,
	initActiveTabTracking,
	initBadgeMembership,
	initBrowserEvents,
	readTabInfo,
	refreshTabBadge,
	takeOmniboxPrompt,
	takePendingPageTabs,
	waitForTabLoad,
} from './browser'
import { findAttachedPage, nextPageHandle, pagesStore, removePage } from './pages'
import { attachmentRefusalNow } from './attachment'
import { initSettings, settingsStore } from './settings'
import { releaseChat } from './chat-claim'
import { attachToHost } from './chat-host'
import { initAgents } from './agents'
import { initSkills } from './skills'
import { initFilesystemState } from './fs/bind'
import { Store } from '../core/store'
import { isOfferedModel, resolveDefaultModel } from '../core/settings'
import { noticeSentence } from '../core/notice'
import { freezePage } from '../core/context/page-block'
import type { OmniboxPrompt } from '../core/omnibox'
import type { PageAccessRequest } from '../core/page-access'
import { RUN_PAUSE_TIMEOUT_MS, SITE_ACCESS_EXPIRED_REASON } from '../core/run-pause'
import type { PageSource } from '../core/types'
import type { PageSnapshot } from '../core/types'
import type { TabAttachment } from '../browser/tools'
import type { PendingPageAdd, TabInfo } from '../browser/protocol'
import { toAppError } from '../providers/errors'
import {
	addHostAccessRequest,
	grantsOrigin,
	hasHostAccess,
	onHostAccessGranted,
	removeHostAccessRequest,
	requestHostAccess,
	supportsHostAccessRequest,
} from '../platform/permissions'

/**
 * Whether the panel has finished opening.
 *
 * Settings alone cannot gate the first paint any more: the panel reopens on the chat it
 * was showing, and rendering the brand-new chat first would flash its title and empty
 * transcript before the saved one lands. The first paint waits for the whole boot.
 *
 * `failed` is why this is a state rather than a boolean. Without it any rejection on the
 * boot path left the three-dot spinner turning forever, with the reason only in the
 * console — which is how the panel behaved in a plain web page, where the requests to the
 * service worker threw.
 */
export type BootStatus = { state: 'loading' } | { state: 'ready' } | { state: 'failed'; message: string }

export const bootStatusStore = new Store<BootStatus>({ state: 'loading' })

export interface AddPageOptions {
	/**
	 * Skip the capture when the same document is already in the chat.
	 *
	 * Only a selection passes this: quoting a passage is not a request for another copy
	 * of its page, and every quote would otherwise cost a second page block. An explicit
	 * add never sets it — see `addPage`.
	 */
	reuseExisting?: boolean
	/**
	 * Where the page comes from. `search` marks the results a tool captured for its own
	 * use: the model reads them like any page, but they are not a reference the user
	 * added, so the list and the transcript leave them out.
	 */
	source?: PageSource
}

/**
 * Capture one tab and append it to the chat on screen.
 *
 * An explicit add always captures, even for a document that is already in the chat: a
 * right-click on a page the user has already added is a request for *this* version, so
 * the new capture becomes the next handle (`p2`) beside the earlier one. That is what
 * makes "what changed on this page?" answerable, and it costs nothing when the page has
 * not changed — the two blocks are small, and their text lives outside the prompt.
 */
export async function addPage(tabId?: number, options: AddPageOptions = {}): Promise<PageSnapshot | undefined> {
	if (addPageBusyStore.get()) return undefined
	addPageBusyStore.set(true)
	addPageProblemStore.set(null)
	try {
		const info = await readTabInfo(tabId)
		if (options.reuseExisting && findAttachedPage(info.url)) return undefined

		// A page is only useful to a model that can read it on demand: the block carries the
		// outline and the handle, and the text is read with the shell. Refusing here is what keeps
		// a chat from holding a page nothing can open, and the row that says so keeps the
		// *condition* rather than the words, so it expires when Settings fixes it.
		if (attachmentRefusalNow('page')) {
			addPageProblemStore.set({ kind: 'refused' })
			return undefined
		}

		const { page } = await extractPage(info.id, info)
		const conversation = conversationStore.get()
		const snapshot = freezePage(
			{ ...page, tabIdHint: info.id },
			conversation.id,
			nextPageHandle(pagesStore.get()),
			options.source,
		)
		await appendPage(snapshot)
		// The page stays connected, so a later question can read it as it is then without a
		// second add. Not awaited and never fatal: the page is in the chat either way.
		void connectLiveBridge(info.id)
		return snapshot
	} catch (error) {
		addPageProblemStore.set({ kind: 'failed', parts: noticeSentence(toAppError(error).message) })
		return undefined
	} finally {
		addPageBusyStore.set(false)
	}
}

/* --------------------------------------------------------------- page access */

/**
 * The grant question on screen, if any — what the box above the composer is about.
 *
 * One slot on purpose: two questions in one strip would be a wall of text, and the panel
 * is one chat at a time. `confirm` is the composer's add button, which asks nothing of
 * Chrome until its Continue is pressed; `waiting` is a capture parked on the grant, and a
 * tool call can be waiting behind it.
 *
 * Chrome's chip has no "denied" event — a dismissed chip and an ignored one look the same
 * from here — so a `waiting` entry stays until the grant arrives or the user answers the
 * box. The copy for both kinds lives in `describePageAccess`, next to the reason for it.
 */
export const pageAccessStore = new Store<PageAccessRequest | null>(null)

/**
 * Tools waiting for the user to decide about a tab, by tab id.
 *
 * One entry per tab is enough: an access request belongs to a tab, and asking twice for
 * the same one would put two chips on it.
 */
const accessWaiters = new Map<number, (attachment: TabAttachment) => void>()

function settleAccess(tabId: number, attachment: TabAttachment): void {
	const waiter = accessWaiters.get(tabId)
	accessWaiters.delete(tabId)
	waiter?.(attachment)
	// The question is answered — granted, refused, stopped or expired — so the run is working
	// again, and the row stops saying it is waiting for a site.
	clearSiteAccessPause()
}

/**
 * Park a tool call until the user decides about a tab's site.
 *
 * This is the only place that knows the run is waiting on a person rather than on Chrome: an
 * origin that is already granted never gets here, so the pause is written exactly when the box
 * is on screen. `url` is what the box names and what the offer says after a reload, which is the
 * whole reason the row exists (`core/run-pause.ts`).
 */
function waitForAccess(tabId: number, url: string, signal?: AbortSignal): Promise<TabAttachment> {
	return new Promise<TabAttachment>((resolve) => {
		/** The deadline's handle, cleared by whichever answer settles the request first. */
		const wait: { timer?: ReturnType<typeof setTimeout> } = {}
		const finish = (attachment: TabAttachment) => {
			clearTimeout(wait.timer)
			resolve(attachment)
		}
		accessWaiters.set(tabId, finish)
		noteSiteAccessPause(tabId, url)
		// A pause has a deadline: the box can stay up as long as the user likes, but a run
		// parked for a day is a hang, so the tool is told the request expired.
		wait.timer = setTimeout(
			() => settleAccess(tabId, { attached: false, reason: SITE_ACCESS_EXPIRED_REASON }),
			RUN_PAUSE_TIMEOUT_MS,
		)
		// Stop is the way out of a request the user never answers; without it the tool call,
		// and with it the run, would wait for ever.
		signal?.addEventListener(
			'abort',
			() => settleAccess(tabId, { attached: false, reason: 'The user stopped the run.' }),
			{
				once: true,
			},
		)
	})
}

/**
 * Finish an add that was allowed: capture the page, then answer whoever is waiting.
 *
 * Every grant ends up here — the chip, the banner's button, the composer's button — so a
 * tool call is settled by the same attach that the user sees in the page strip. A grant
 * can also arrive twice, because `permissions.request()` resolving true and `onAdded`
 * firing for the same origins both report it, so the captures are shared per tab.
 */
const grantsInFlight = new Map<number, Promise<TabAttachment>>()

function grantAccess(tabId: number, source: PageSource = 'user'): Promise<TabAttachment> {
	const running = grantsInFlight.get(tabId)
	if (running) return running

	const grant = (async (): Promise<TabAttachment> => {
		if (pageAccessStore.get()?.tabId === tabId) pageAccessStore.set(null)
		const page = await queuePageAdd(tabId, { source })
		const attachment: TabAttachment = page
			? { attached: true, page: page.handle }
			: { attached: false, reason: 'The page could not be read.' }
		settleAccess(tabId, attachment)
		return attachment
	})()

	grantsInFlight.set(tabId, grant)
	return grant.finally(() => {
		grantsInFlight.delete(tabId)
	})
}

/**
 * Add the page in `tabId`, asking for access to its site when that is not granted yet.
 *
 * This is the path for a tab a tool opened. Reading that tab costs an `await`, and the
 * modal grant only answers while a click's gesture is still live, so by the time we get
 * here there is none left. What remains is the address-bar chip (`addHostAccessRequest`,
 * Chrome 133+), which needs no gesture — and nothing happens when the browser will not
 * show one, which is why the box above the composer carries a Continue of its own. The
 * composer's add button does not come through here; see `addCurrentPage`.
 */
export async function addPageWithAccess(tabId: number, url: string): Promise<void> {
	if (await hasHostAccess(url)) {
		await grantAccess(tabId)
		return
	}

	if (supportsHostAccessRequest() && (await addHostAccessRequest(tabId))) {
		pageAccessStore.set({ kind: 'waiting', tabId, url, chip: true })
		return
	}

	if (await requestHostAccess(url)) {
		await grantAccess(tabId)
		return
	}

	// A browser without a chip can never show anything from here, so the page cannot be
	// added at all unless the user goes through the context menu instead.
	pageAccessStore.set({ kind: 'waiting', tabId, url, chip: false })
}

/**
 * Add the page on screen — the composer's add button.
 *
 * The click asks Chrome nothing. A site grant is permanent for every later chat, so a
 * modal that appears the moment someone presses "+" decides that for them before they
 * know what they are deciding; the box explains the two routes instead, and its Continue
 * is a fresh click whose gesture can still open the modal. That is also why the panel
 * tracks the active tab (`activeTabStore`): nothing here has to be read before asking.
 *
 * A site that is already granted is added outright — loopback included, since there is
 * nothing to decide — and the capture still goes through `grantAccess`, so a tool waiting
 * on that same tab is settled by it.
 */
export async function addCurrentPage(): Promise<void> {
	const tab = activeTabStore.get()
	if (!tab) {
		addPageProblemStore.set({
			kind: 'failed',
			parts: noticeSentence('There is no page on screen to add. Open a website, then try again.'),
		})
		return
	}

	// A tool is already parked on that decision. Replacing the box would hide the only
	// place that says so, and the tool would wait for an answer nobody was asked for.
	if (pageAccessStore.get()?.kind === 'waiting') {
		addPageProblemStore.set({ kind: 'failed', parts: noticeSentence('Finish the page request above first.') })
		return
	}

	if (attachmentRefusalNow('page')) {
		addPageProblemStore.set({ kind: 'refused' })
		return
	}

	if (await hasHostAccess(tab.url)) {
		await grantAccess(tab.id)
		return
	}

	pageAccessStore.set({ kind: 'confirm', tabId: tab.id, url: tab.url })
}

/**
 * The box's Continue button: ask Chrome for the site, then act on the answer.
 *
 * Its click is a fresh gesture, so `requestHostAccess` must be the first await — that is
 * the whole reason the box exists instead of the modal appearing on the add itself.
 *
 * A `confirm` request has nothing waiting behind it: allowing adds the page, declining
 * only closes the box, because there is no parked capture to abandon. A `waiting` request
 * keeps its box on a decline — the tool call is still open, so hiding the only control
 * that can finish it would leave the run silent.
 */
export async function allowPageAccess(): Promise<void> {
	const pending = pageAccessStore.get()
	// An update box is answered by Replace, a copy or Cancel: it asks nothing of Chrome, and a
	// grant would answer a question nobody asked.
	if (!pending || pending.kind === 'update') return

	const granted = await requestHostAccess(pending.url)
	if (pending.kind === 'confirm') {
		if (pageAccessStore.get() === pending) pageAccessStore.set(null)
		if (granted) await grantAccess(pending.tabId)
		return
	}

	if (!granted) return
	await removeHostAccessRequest(pending.tabId)
	await grantAccess(pending.tabId, pending.source)
}

/**
 * The "Add page to chat" button on a tool card.
 *
 * When the tool is still waiting for access to that tab this is the same decision the
 * box's Continue makes — only the control is different. It has to go through
 * `allowPageAccess`: offering the chip again would return without settling the waiting
 * call, which is a button that looks dead and a run that never resumes.
 */
export async function addTabPage(tabId: number): Promise<void> {
	if (pageAccessStore.get()?.tabId === tabId) {
		await allowPageAccess()
		return
	}
	try {
		const info = await readTabInfo(tabId)
		await addPageWithAccess(info.id, info.url)
	} catch (error) {
		addPageProblemStore.set({ kind: 'failed', parts: noticeSentence(toAppError(error).message) })
	}
}

/**
 * Take the request back: the chip disappears, nothing is added, and a waiting tool is told.
 *
 * The user may still add the page the recommended way — the context menu or the toolbar
 * button — and that add settles the tool through `addQueuedPage`.
 */
export async function cancelPageAccess(): Promise<void> {
	const pending = pageAccessStore.get()
	pageAccessStore.set(null)
	if (pending?.kind !== 'waiting') return
	settleAccess(pending.tabId, { attached: false, reason: 'The user did not allow access to that site.' })
	await removeHostAccessRequest(pending.tabId)
}

/**
 * The user allowed a site: add the page that was waiting for it.
 *
 * The origins come from the browser rather than from the request, so they are matched
 * against the pending page's own pattern instead of compared as strings. A `confirm`
 * request is not answered here: it asked Chrome for nothing, so a grant that matches it
 * came from somewhere else and the box is still the user's to answer.
 */
async function completePageAccess(origins: string[]): Promise<void> {
	const pending = pageAccessStore.get()
	if (pending?.kind !== 'waiting' || !grantsOrigin(origins, pending.url)) return
	await grantAccess(pending.tabId, pending.source)
}

/**
 * Attach the tab a tool opened, waiting for the user to decide first.
 *
 * A search is not finished when Chrome opens a tab: the model cannot read that tab until
 * its origin is granted, so the tool call stays open until the user answers. That is the
 * whole point — a result saying "ask the user to add the tab" ends the turn, and by the
 * time the grant arrives the model has already given up on the page. Approving attaches
 * the page here, so the next step of the same run can read it.
 *
 * `read_page` with a URL uses the same pipeline: it opens a page and the model must not
 * carry on guessing before that page is either in the chat or explicitly refused.
 *
 * No gesture is left by the time a tool runs, so the modal cannot be asked for: the
 * address-bar chip is offered, and the banner carries a button whose own click is one.
 */
export async function attachToolTab(
	tabId: number,
	signal?: AbortSignal,
	source: PageSource = 'user',
): Promise<TabAttachment> {
	// The tab was created a moment ago and is still loading; reading it now would capture
	// an empty document and settle the call on nothing.
	await waitForTabLoad(tabId)
	if (signal?.aborted) return { attached: false, reason: 'The user stopped the run.' }

	let info: TabInfo
	try {
		info = await readTabInfo(tabId)
	} catch (error) {
		return { attached: false, reason: toAppError(error).message }
	}

	// A page is only worth attaching for a model that can read it. Asking for the grant
	// first would make the user allow a whole site for nothing. The tool result is flat text:
	// nothing in a tool message can be a link.
	const refusal = attachmentRefusalNow('page')
	if (refusal) return { attached: false, reason: refusal.text }

	if (await hasHostAccess(info.url)) return grantAccess(tabId, source)

	const answer = waitForAccess(tabId, info.url, signal)
	const offered = supportsHostAccessRequest() && (await addHostAccessRequest(tabId))
	pageAccessStore.set({ kind: 'waiting', tabId, url: info.url, chip: offered, source })
	return answer
}

/**
 * Add a selection: the quote goes into the draft, and the page it came from is captured
 * so the model knows the title and URL and can read the rest of the page with the page
 * tools. The quote lands even when the capture is refused (a model without tools), since
 * the selected text alone is still useful. A page already in the chat is reused rather
 * than captured again.
 */
async function addSelection(text: string, tabId: number): Promise<void> {
	quoteSelection(text)
	await queuePageAdd(tabId, { reuseExisting: true })
}

/**
 * Page adds run one at a time.
 *
 * `addPage` returns early while another capture is running, which is what keeps the
 * panel from capturing twice; but the boot drain, the context-menu nudge and an omnibox
 * prompt can all ask for one in the same tick, and a dropped add is invisible to the
 * user. Chaining them makes the busy guard unreachable from here.
 */
let addPageChain: Promise<void> = Promise.resolve()

function queuePageAdd(tabId: number, options?: AddPageOptions): Promise<PageSnapshot | undefined> {
	const next = addPageChain.then(() => addPage(tabId, options))
	addPageChain = next.then(
		() => undefined,
		() => undefined,
	)
	return next
}

/** Add every page the user asked for while the panel was not listening. */
async function drainPendingPages(): Promise<void> {
	try {
		const entries = await takePendingPageTabs()
		for (const entry of entries) await addQueuedPage(entry)
	} catch (error) {
		// The drain is awaited during boot and voided by the event wiring, so it may never reject:
		// a worker that answers nothing — or not at all — has no pages to add. A capture that
		// fails reports itself through `addPageProblemStore`.
		console.warn('[lbai] could not collect the pages queued for this panel', error)
	}
}

/**
 * Add a tab the user asked for from the browser's own UI — the context menu or the
 * toolbar button.
 *
 * Those gestures grant `activeTab`, which is why they need no site permission and are the
 * route the box recommends. When one of them answers the box for the very tab it is about,
 * the question is settled: the box goes, and a tool waiting on that tab is finished by the
 * same capture. Going straight to `queuePageAdd` there would add the page and leave the
 * tool parked until the run was stopped.
 */
async function addQueuedPage(entry: PendingPageAdd): Promise<void> {
	const pending = pageAccessStore.get()
	// The box is already asking about this tab; a second gesture is not a second question.
	if (pending?.kind === 'update' && pending.tabId === entry.tabId) return
	if (pending?.kind === 'confirm' && pending.tabId === entry.tabId) {
		pageAccessStore.set(null)
		await queuePageAdd(entry.tabId)
		return
	}
	if (pending?.kind === 'waiting' && pending.tabId === entry.tabId) {
		pageAccessStore.set(null)
		await removeHostAccessRequest(entry.tabId)
		await grantAccess(entry.tabId, pending.source)
		return
	}
	await addTab(entry)
}

/**
 * Add the tab — or ask, when the toolbar button was pressed on a page the chat already has.
 *
 * A context-menu add is an explicit request for *this* version of the page, so it captures
 * again and appends a second copy: that is what makes "what changed?" answerable. A toolbar
 * click is not that explicit — the badge said the page is connected, and the user pressed the
 * button anyway — so it asks, and the two ordinary answers (replace, or add a copy) are both
 * operations the page menu already offers.
 */
async function addTab(entry: PendingPageAdd): Promise<void> {
	if (entry.via === 'toolbar') {
		const existing = await attachedPageFor(entry.tabId)
		if (existing) {
			pageAccessStore.set({
				kind: 'update',
				tabId: entry.tabId,
				url: existing.url,
				pageHandle: existing.handle,
				canReplace: !existing.messageId,
			})
			return
		}
	}
	await queuePageAdd(entry.tabId)
}

/** The page this chat holds for the tab on screen, if it holds one. */
async function attachedPageFor(tabId: number): Promise<PageSnapshot | undefined> {
	try {
		const info = await readTabInfo(tabId)
		return findAttachedPage(info.url)
	} catch {
		// A tab that cannot be read is one the add will report on; there is nothing to compare.
		return undefined
	}
}

/**
 * Answer the update box by replacing this chat's copy with the version on screen.
 *
 * The block of a page that already reached a turn is part of what was sent, so replacing it
 * would rewrite history — the box does not offer the choice, and this refuses it as well
 * rather than trusting the caller. A pending page is simply removed and captured again: the
 * handle is reused because `nextPageHandle` counts the highest live one, so the page keeps
 * its name and the log records the removal and the new capture in order.
 */
export async function replacePendingPage(): Promise<void> {
	const pending = pageAccessStore.get()
	if (pending?.kind !== 'update') return
	const page = pagesStore.get().find((entry) => entry.handle === pending.pageHandle)
	if (!page) {
		pageAccessStore.set(null)
		return
	}
	if (!(await removePage(page))) {
		// It reached a turn between the question and the answer, so the question changed.
		pageAccessStore.set({ ...pending, canReplace: false })
		return
	}
	pageAccessStore.set(null)
	await queuePageAdd(pending.tabId)
}

/** Answer the update box by adding the version on screen beside the copy already here. */
export async function addPageCopy(): Promise<void> {
	const pending = pageAccessStore.get()
	if (pending?.kind !== 'update') return
	pageAccessStore.set(null)
	await queuePageAdd(pending.tabId)
}

/* ------------------------------------------------------------- omnibox prompts */

/**
 * One omnibox prompt at a time. The worker hands an entry over only once, but a nudge
 * that lands while the boot drain is already taking would still have both waiting on the
 * same entry, so the drains share one chain.
 *
 * The promise it returns is already caught, because every caller `void`s it and a rejection
 * nobody holds is reported as an unhandled one. That also covers the chain's own value: the
 * `catch` used to guard the tail only, which left the caller holding the rejecting promise.
 */
let omniboxChain: Promise<void> = Promise.resolve()

function drainOmniboxPrompt(): Promise<void> {
	const next = omniboxChain.then(runPendingOmniboxPrompt, runPendingOmniboxPrompt)
	omniboxChain = next.catch((error: unknown) => {
		console.warn('[lbai] could not collect a prompt accepted in the address bar', error)
	})
	return omniboxChain
}

async function runPendingOmniboxPrompt(): Promise<void> {
	const prompt = await takeOmniboxPrompt()
	if (prompt) await startOmniboxChat(prompt)
}

/**
 * Run a prompt accepted in the address bar: a new chat, the page it was typed on, and
 * the prompt sent.
 *
 * The page is added *before* the turn, not as part of it: `startTurn` claims pending
 * pages into the new user message, so the first request already carries the frozen block
 * exactly as if the page had been added from the context menu.
 */
async function startOmniboxChat(prompt: OmniboxPrompt): Promise<void> {
	// Asking for this chat is asking not to stay in the one on screen, which is stopped
	// and stays in Chats.
	await newChat()
	// A page that could not be read puts its message above the composer; the prompt is
	// still what the user typed, so it is sent either way.
	if (prompt.tabId !== undefined) await queuePageAdd(prompt.tabId)
	if (!conversationStore.get().model) {
		// Nothing can run without a model, and losing the typed prompt to a failed turn
		// would be worse than handing it back to the composer.
		setDraft(prompt.text)
		return
	}
	void submitPrompt(prompt.text)
}

/**
 * Open the panel, and report what happened.
 *
 * The whole boot is one attempt: there is no state worth painting from half of it, so a
 * failure lands on `bootStatusStore` as `failed` and the panel says so instead of turning
 * three dots forever. `src/app/main.tsx` therefore `void`s this call — the rejection is
 * handled here, where the message can be shown.
 */
/**
 * Say once, at boot, whether the run host answered.
 *
 * The loop still lives in this document, so nothing acts on the answer — but a report that the
 * panel "is the host" or "found one" is the first fact anyone investigating this migration needs,
 * and a build that cannot state it costs a debug session. The probe is bounded and never rejects:
 * in the web build nobody answers, which is an answer.
 */
/** What the one probe during boot found, so the boot line costs no second round trip. */
let attachedHost: Awaited<ReturnType<typeof attachToHost>> = null

/**
 * Say once, at boot, who owns the loop.
 *
 * It reuses the attach probe rather than asking again: the answer cannot have changed in the
 * milliseconds between, and a second bounded probe is a second boot delay in the common case where
 * there is no host at all.
 */
function reportRunHost(): void {
	const host = attachedHost
	console.info(
		host
			? `[lbai] run host: ready at ${host.href} (tmp: ${host.session}${host.ownsLog ? ', owns the run' : ''})`
			: '[lbai] run host: not running — this document owns the loop',
	)
}

export async function bootstrap(): Promise<void> {
	try {
		await runBoot()
		bootStatusStore.set({ state: 'ready' })
	} catch (error) {
		const message = toAppError(error).message
		// A boot that failed is genuinely a failure, so an entry on `chrome://extensions` → Errors
		// is earned here — unlike an expected condition, which must stay below `warn` because that
		// page collects warnings too (`slm-harness`). `warn` rather than `error` because the
		// exception has already been turned into words the panel shows.
		console.warn('[lbai] the panel could not start', error)
		bootStatusStore.set({ state: 'failed', message })
	}
}

async function runBoot(): Promise<void> {
	await initSettings()
	// **Ask whether anyone owns the chat before this document does anything to it.**
	//
	// Attaching first is not tidiness: a panel that numbered a chat, claimed it and loaded a log
	// before discovering a host would have written to a log it was about to hand away. One probe,
	// bounded, and no host — a web build, the dev sandbox — leaves this document the writer.
	const host = await attachToHost()
	if (host) {
		// Kept for the boot line below, so the probe happens once rather than twice.
		attachedHost = host
		// The host's snapshot is already the chat on screen, so the subtree that numbers, claims and
		// restores one is the writer's job and is skipped. Everything below still runs: appearance,
		// tab tracking, and the bindings a tool needs are this document's.
		console.info('[lbai] this panel is a view; the run host owns the chat')
	}
	// The filesystem exists before any chat does: a chat directory is created when the chat is
	// opened, and the mounts themselves are the same on every boot.
	await initFilesystemState()
	// The catalogues are read from that tree, so they come after it: a custom agent or skill is
	// a file the explorer can edit, and the panel has to list it without a reload.
	await initAgents()
	await initSkills()
	// One line saying who owns the loop: "is the other document there" is the first question every
	// report about this migration starts from, and a boot that cannot answer it costs a debug
	// session.
	reportRunHost()
	// The add button needs to know which page it would capture before it can ask for
	// access to that page's site, so tracking starts with the rest of the panel.
	initActiveTabTracking()
	// A tool that opens a tab (`search_web`, `read_page` with a url) hands it here to be
	// attached, and waits for the answer so the same run can read the page it found.
	bindTabAttach(attachToolTab)
	// The page-access box asks about a page of the chat on screen, so a chat switch withdraws it.
	// `chat` cannot import this module (it imports the reverse), so the handler is handed over.
	bindPageAccessDismiss(cancelPageAccess)

	// **A view runs the rest of this boot too, and that is the point of it.** What a view must not
	// do is number, claim or fold a chat — the host did all three before it answered — and every
	// function below already refuses that when attached (`ensureChatId`, `newChat`, `refreshContext`,
	// `restoreLastConversation`). What it *must* do is everything that is the panel's own: tracking
	// the tab, the badge's membership, the site-grant handler, repairing a model the provider no
	// longer offers, and draining a page or a prompt the browser queued. Returning early here made
	// the "Add current page" button, the toolbar add and the context-menu add dead in exactly the
	// build that has a harness — which is every extension build.

	// A prompt accepted in the address bar asks for a new chat, so the chat the panel was
	// showing is not reopened: it would be replaced a moment later, and a long transcript
	// is a lot to load just to throw away. One attempt only, so a panel opened any other
	// way does not pay a retry delay before its first paint; the drain at the end of the
	// boot covers a prompt that lands a moment later.
	//
	// Tolerated rather than only moved: this handoff exists solely for a prompt typed in the
	// address bar, and a panel opened where that keyword does not exist has nothing to collect.
	// A rejected take would otherwise cost the panel the chat it is about to restore.
	const omniboxPrompt = await takeOmniboxPrompt(1).catch(() => null)
	if (!omniboxPrompt) {
		// The panel reopens on the chat it was showing. Restoring before the browser events
		// are wired keeps a page add from landing in the chat that is about to be replaced;
		// the worker queues those tabs, so `drainPendingPages` still delivers them.
		try {
			await restoreLastConversation()
		} catch {
			// A failed restore must not cost the panel its event wiring: the next chat still
			// works, it is simply new.
		}
	}

	// The chat in the store was created before a database existed to name it, and the panel
	// must not paint — or send — before it has its number. A restored chat already has one.
	await ensureChatId()

	const settings = settingsStore.get()
	const conversation = conversationStore.get()
	if (!conversation.model && settings.defaultModel) setModel(settings.defaultModel)

	// The worker both queues a tab and broadcasts `page.add`, so both paths drain the same
	// queue: whichever arrives first adds the page, and the other one finds it gone. An
	// omnibox prompt is nudged the same way, and the prompt itself stays in the worker.
	initBrowserEvents({
		onPageAdd: () => void drainPendingPages(),
		onSelection: (text, tabId) => void addSelection(text, tabId),
		onPromptAdd: () => void drainOmniboxPrompt(),
	})

	// The badge's symbol is the chat's membership, so a page joining or leaving the chat — or the
	// chat itself changing — repaints it. The store is the one place all three pass through.
	initBadgeMembership()
	// The restore above filled the store before this subscription existed, so the badge painted
	// by `initActiveTabTracking` did not know which pages the chat holds. Repaint now that it does.
	void refreshTabBadge()
	// A site the user allowed is the answer to a pending add, whichever prompt asked for
	// it: the chip in the toolbar, or the modal on a browser without one.
	onHostAccessGranted((origins) => void completePageAccess(origins))

	settingsStore.subscribe(() => {
		const current = settingsStore.get()
		const active = conversationStore.get()
		// Two ways the header can be out of step with the list it came from: it names a model
		// nobody offers (a provider removed, a model unticked, or, in the dev sandbox, an id edited
		// in `.env`), or it names **none at all** because this chat was opened before any provider
		// existed. Both are repaired here by the same rule `resolveDefaultModel` applies to the
		// default itself, and both used to need reopening the panel: a chat pinned to nothing could
		// only answer "add a provider", even to a user who had just added one.
		if (!active.model || !isOfferedModel(current.providers, active.model)) {
			const repaired = resolveDefaultModel(current.providers, current.defaultModel)
			if (repaired) setModel(repaired)
		}
		refreshContext()
	})

	// Pages are bound by the restore above, and a fresh chat starts with none.
	refreshContext()

	// Last, with settings, the default model and the event wiring in place. An omnibox
	// prompt wins over a page queued by the context menu: it asks for a new chat, and
	// adding the page first would capture it only to throw it away.
	if (omniboxPrompt) {
		await startOmniboxChat(omniboxPrompt)
	} else {
		// A context-menu click that happened before the panel finished loading.
		await drainPendingPages()
		// The entry may have been stored after the take above, and the nudge that came with
		// it is only useful once the event wiring exists — which it did not, a moment ago.
		void drainOmniboxPrompt()
	}

	window.addEventListener('pagehide', () => {
		// Closing a panel releases the chat, not the run: the claim is this window's, and a window
		// that is gone must not keep a chat locked. The run is a fact of the chat (§ARCHITECTURE 6),
		// not of the document that started it.
		void releaseChat()
		void flushPersistence()
	})
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') void flushPersistence()
	})
}
