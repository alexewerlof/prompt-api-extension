import type { ChatMessage, Conversation, ModelRef, PageSnapshot, PromptTab } from '../core/types'
import { Store } from '../core/store'
import { createId, now } from '../core/util'
import { isOfferedModel, resolveDefaultModel } from '../core/settings'
import type { RunLimit } from '../core/run-limit'
import type { InterruptedRun } from '../core/run-pause'
import { toAppError } from '../providers/errors'
import { ensureProviderReachable } from '../providers/probe'
import type { ContextSnapshot, RunError, RunPort, RunState, RunStatus, TurnSelection } from '../harness/ports'
import { createRunPort } from '../harness/bind'
import {
	drainQueue,
	isDraining,
	runTurn,
	setSwitchingConversation,
	startTurn,
	stopRun,
	summarize,
} from '../harness/run'
import { refreshContext as recomputeContext, resolveSelection, sameModel } from '../harness/request'
import { settingsStore } from './settings'
import { dismissPageAccess, pageIsLive, refreshActiveTab } from './browser'
import { ensureChatDirectory, reconcileChatDirectories } from './fs/fs'
import { livePath, liveTabPath } from '../core/fs/live'
import { deleteConversation, loadConversation, loadPages, savePage } from './database'
import { listChatHeaders } from './db/chats'
import { allocateChatId } from './db/chat-id'
import { flushChatLog, persistChatEvents } from './chat-log'
import { clearOpenChatId, readOpenChatId, writeOpenChatId } from './panel-state'
import { bindClaimLost, bypassFence, chatLockStore, claimChat, claimHolder, releaseChatOf } from './chat-claim'
import { clearRun, readRun, writeRun } from './db/runs'
import { readMeta, writeMeta } from './db/kv'
import { bindPages, findAttachedPage, findSameSitePage, isPageReference, lastPageAddedStore, pagesStore } from './pages'
import { bindQueue, enqueuePrompt, flushQueuePersistence, loadQueueFor, queueStore } from './queue'
import { addPageProblemStore, pendingAgentStore, pendingSkillsStore } from './composer'
import { askHost, isAttached } from './host-link'

export type { ContextSnapshot, RunError, RunState, RunStatus, TurnSelection }
/**
 * True in the run host, which is the chat's only writer.
 *
 * The claim is a fact about **windows** — which one may show a chat — and an offscreen document has
 * none, so there is nothing to claim against. What changes here is only that: which chat is on
 * screen, and whether the log may be written, are the same question here because there is one
 * writer.
 */
let hostOwned = false

/** Become the run host (`src/harness/host.ts`): skip claims, and stop fencing writes. */
export function setHostOwned(): void {
	hostOwned = true
	bypassFence(true)
}

/** Claim a chat for this window, unless this document is the host (which does not claim). */
async function claimForView(conversationId: string, force = false): Promise<boolean> {
	if (hostOwned) return true
	return claimChat(conversationId, force ? { force: true } : {})
}

/** Drop a pending agent or skills choice, so the chat on screen is what the composer shows. */
function clearPendingSelection(): void {
	pendingAgentStore.set(undefined)
	pendingSkillsStore.set(undefined)
}

/* --------------------------------------------------------------------- state */

/**
 * The name the panel holds a chat under before the database has named it.
 *
 * The store is seeded when this module loads, and a chat's id comes from an IndexedDB
 * transaction, which cannot run there. `ensureChatId` replaces it during boot, before the
 * panel paints and so before anything can be written to it. Exported so a test can put the
 * store back into the state a freshly loaded panel is in.
 */
export const PENDING_CHAT_ID = 'new'

/** A chat with the number its caller allocated (`allocateChatId`), and nothing on it yet. */
export function createConversation(model: ModelRef | null, id: string): Conversation {
	const timestamp = now()
	return {
		id,
		title: 'New chat',
		createdAt: timestamp,
		updatedAt: timestamp,
		model,
		messages: [],
		summary: null,
		contextTokens: 0,
	}
}

export const conversationStore = new Store<Conversation>(createConversation(null, PENDING_CHAT_ID))
// The panel opens on a fresh chat, so its queue starts empty.
bindQueue(conversationStore.get().id)
export const runStore = new Store<RunState>({ status: 'idle' })

/**
 * Set when a run stopped at one of its bounds, not because the model was done.
 *
 * Either bound — the step cap or the time cap — stops the loop while the model still wants
 * tools, and a run that simply ends there is indistinguishable from a hang. So both set this
 * store and the panel asks one question: spend another budget, or leave the answer as it
 * stopped.
 *
 * The bounds are per run, so continuing is a new run over the same answer: the step counter
 * starts again from zero, the clock starts again at the next first token, and the tool calls
 * that already ran are replayed from the transcript rather than repeated.
 */
export const runLimitStore = new Store<RunLimit | null>(null)

/**
 * A run whose host died, as the panel offers to pick it up.
 *
 * This is the second half of the run row (`db/runs`): the row says a run was streaming, and a
 * panel that reads it without having written it knows the answer was interrupted. The offer is
 * kept until the user answers it — Continue re-runs the same answer over the tool calls the
 * transcript already carries, Dismiss leaves it as it stopped.
 */
export const interruptedStore = new Store<InterruptedRun | null>(null)

export const contextStore = new Store<ContextSnapshot>({
	parts: [],
	usedTokens: 0,
	contextWindow: 0,
	compactionAt: 0,
	ratio: 0,
	budget: null,
})

/**
 * Set when the user stops the loop with prompts still queued. The next prompt only
 * starts when they press Continue, so Stop is not a "run everything" button.
 */
export const queuePausedStore = new Store(false)

/**
 * The loop's view of this document.
 *
 * Everything a run needs from the panel that is not a leaf store — the conversation on
 * screen, its run state, the meter and the queue pause — is passed here. The port itself
 * (`../harness/bind`) reads the rest of the stores directly, so `src/harness` never imports
 * this file and there is no cycle to reason about.
 */
const runPort: RunPort = createRunPort({
	conversation: () => conversationStore.get(),
	commit,
	run: () => runStore.get(),
	context: () => contextStore.get(),
	setRun: (state) => runStore.set(state),
	setRunLimit: (limit) => runLimitStore.set(limit),
	setInterrupted: (run) => interruptedStore.set(run),
	setContext: (snapshot) => contextStore.set(snapshot),
	queuePaused: () => queuePausedStore.get(),
})

/**
 * Another window took the chat this one was showing.
 *
 * Stopping is the whole point: two panels writing to one log is two interleaved conversations,
 * which is exactly what the user saw before the claim existed. The answer that was streaming is
 * recorded as stopped by the same path a Stop takes, so the transcript keeps what it wrote and
 * the run row does not pretend an answer is still coming.
 */
function handleClaimLost(): void {
	// A handover, not a Stop: the user never asked for this answer to end, so it is recorded as
	// interrupted and the window that took the chat can offer to pick it up.
	stopRun('handover')
	// **Park the queue anyway.** The queue belongs to the chat, and this window must not drain it
	// into a log it no longer owns — that would be the second writer this whole file exists to
	// prevent, arriving a heartbeat later through the drain instead of the composer. The window
	// that took the chat has its own queue and drains it there.
	if (queueStore.get().length > 0) queuePausedStore.set(true)
	runStore.set({ status: 'idle' })
	chatLockStore.set({ conversationId: conversationStore.get().id, title: conversationStore.get().title, lost: true })
}

// Registered once, at import: the losing panel must react without anybody calling it.
bindClaimLost(() => handleClaimLost())

/* --------------------------------------------------------------- persistence */

/**
 * Publish a conversation to the panel, and remember which chat it is.
 *
 * There is no save here. A conversation is a fold of its log, so persistence happens where a
 * fact is produced — `startTurn` for the user line, each finished part, each tool call — rather
 * than by writing the whole document back on a debounce. That is also what makes an earlier
 * turn impossible to rewrite: no code path writes one.
 */
export function commit(conversation: Conversation): void {
	conversationStore.set(conversation)
	rememberOpenChat(conversation.id)
}

/**
 * Record which chat is on screen.
 *
 * That fact is not part of any chat — it belongs to the *window* (`ui.state.<owner>`), so it is
 * written on its own and by whoever changed what the window shows. For an attached panel that
 * is the host's snapshot, not `commit`: the view never builds a conversation, so if only `commit`
 * wrote this record, closing an attached panel and reopening it with no host would forget the
 * chat the user was reading — which is exactly what a reload after a host crash does.
 *
 * The guard keeps a run's many commits from writing the same id again.
 */
export function rememberOpenChat(id: string): void {
	if (id === rememberedChatId) return
	rememberedChatId = id
	void writeOpenChatId(id)
}

/** Wait for every log line queued so far, and for the prompt queue's own writes. */
export async function flushPersistence(): Promise<void> {
	if (isAttached()) {
		await askHost({ type: 'flush' })
		return
	}
	await Promise.all([flushChatLog(), flushQueuePersistence()])
}

/** Chat whose id is already in storage; the panel restores it on its next load. */
let rememberedChatId: string | null = null

/** Recompute the context meter (called on every conversation or settings change). */
export function refreshContext(): void {
	// The host publishes the meter with every snapshot, so a view recomputing it would be a second
	// answer to the same question — and from a conversation it only mirrors.
	if (isAttached()) return
	recomputeContext(runPort)
}

/* ------------------------------------------------------------------ actions */

/**
 * Give the chat on screen its number, if it does not have one yet.
 *
 * Called once, from boot: the chat the panel opens on is created when this module loads, and
 * it cannot have an id before a database transaction has run. A restored chat already has
 * one, so this leaves it alone.
 */
export async function ensureChatId(): Promise<void> {
	// A view is handed a numbered chat by the host; numbering one here would be a second allocator.
	if (isAttached()) return
	const conversation = conversationStore.get()
	if (conversation.id !== PENDING_CHAT_ID) return
	const id = await allocateChatId()
	conversationStore.set({ ...conversation, id })
	// The queue was bound to the placeholder at load time; nothing can be in it yet.
	bindQueue(id)
	// A chat nobody else can have heard of yet: no lease has to be won.
	await claimForView(id)
	// The number is also the name of the chat's place in the tree, which is the shell's working
	// directory. Boot reconciles the directories of chats that already existed; this is the one
	// that did not exist until a moment ago.
	await ensureChatDirectory(id)
}

/**
 * Start a new chat, with the next number.
 *
 * The number is taken before anything is swapped, so a run still streaming keeps writing to
 * the chat it belongs to until the new one is ready to replace it.
 */
export async function newChat(): Promise<void> {
	// A view does not create a chat, it asks for one: the id, the directory and the claim all
	// belong to the writer, and the snapshot that comes back is the chat.
	if (isAttached()) {
		await askHost({ type: 'open', id: null })
		return
	}
	const id = await allocateChatId()
	stopGeneration()
	const settings = settingsStore.get()
	const previous = conversationStore.get()
	const conversation = createConversation(previous.model ?? settings.defaultModel, id)
	commit(conversation)
	// A chat with a number nobody else can hold yet, so no lease is lost by switching to it.
	await claimForView(id)
	// A chat this window was showing is released when it is no longer the one on screen.
	chatLockStore.set(null)
	// The chat's directory is its place in the tree and the shell's working directory, and boot's
	// reconcile only visits chats that were already stored then. Without this a chat made after
	// boot answers `ls -l .` with "No such file or directory" — a failure the model reads as
	// "the directory is empty".
	await ensureChatDirectory(id)
	// A new chat starts from the base prompt and the built-in skills, not from what the last
	// one had been switched to.
	clearPendingSelection()
	// Pages belong to the chat that added them, so a new chat starts empty.
	bindPages([])
	// The outgoing chat keeps its own persisted queue; the new one starts empty.
	bindQueue(conversation.id)
	queuePausedStore.set(false)
	// A bound's offer and an interrupted answer both belong to the chat that produced them, not
	// to a chat opened afterwards.
	runLimitStore.set(null)
	interruptedStore.set(null)
	// A page-access question names a page handle of the chat that was on screen — "replace p1,
	// or add a copy?" — so it is withdrawn with the chat. Cancelling settles anything that was
	// waiting on the answer, which is what pressing Cancel would have done. An add error is the
	// same kind of leftover: it says something about an action in the chat that is gone.
	await dismissPageAccess()
	addPageProblemStore.set(null)
	runStore.set({ status: 'idle' })
	refreshContext()
}

/**
 * Bring back the question a chat's last run left behind.
 *
 * Two sources, and neither alone is enough. The **row** (`core/run-pause.ts`) names what a run was
 * waiting on, and it is only spent when the user answers it:
 *
 * - `paused{run-limit}` is a decision the user has not made, so it comes back with the same
 *   numbers and Continue spends another budget over the same answer.
 * - `paused{approval}` or `paused{site-access}` names a promise that died with the document that
 *   held it, so the question cannot be answered any more — but naming it is what makes the offer
 *   make sense, and Continue re-runs the step the tool never got to.
 * - `paused{queue}` is a Stop with prompts still queued. The queue itself is the durable fact, so
 *   the panel parks from it and the row is spent here.
 * - `running` was written by a host that is gone, which is the crash the offer exists for.
 *
 * The **fold** is the fallback, and it is the more authoritative one: a chat whose last answer never
 * reached `turn.finished` reads as `interrupted`, and no row is needed to know that. That is the
 * hand-over case — another window took the chat, its run was stopped from outside, and it recorded
 * the answer as interrupted — as well as a run that ended without leaving a row.
 *
 * A row that names an answer the transcript no longer holds is dropped, and a dismissed offer stays
 * dismissed (`interruptDismissedKey`): a message that never finished is a fact and stays in the
 * fold for ever, so without that record every reload would ask again.
 */
async function restoreRunState(conversation: Conversation): Promise<void> {
	const row = await readRun(conversation.id)
	runLimitStore.set(null)
	interruptedStore.set(null)

	/** The newest answer, which is the only one Continue can pick up. */
	const newest = conversation.messages.at(-1)
	const unfinished = newest?.role === 'assistant' && newest.status === 'interrupted' ? newest : null
	const dismissed = unfinished ? await readMeta<string>(interruptDismissedKey(conversation.id)) : undefined
	/** The offer a fold can support on its own, when the user has not already answered it. */
	const offerFromFold = unfinished && dismissed !== unfinished.id ? { messageId: unfinished.id } : null

	if (!row) {
		if (offerFromFold) interruptedStore.set(offerFromFold)
		return
	}

	const known = conversation.messages.some((message) => message.id === row.messageId && message.role === 'assistant')
	if (!known) {
		await clearRun(conversation.id)
		if (offerFromFold) interruptedStore.set(offerFromFold)
		return
	}

	if (row.status === 'paused' && row.pause?.kind === 'run-limit') {
		runLimitStore.set(row.pause.limit)
		return
	}
	if (row.status === 'paused' && row.pause?.kind === 'queue') {
		// Parked, not interrupted: the queue is what says so, and the row has done its job.
		await clearRun(conversation.id)
		if (offerFromFold) interruptedStore.set(offerFromFold)
		return
	}
	// A question whose answer is gone, or a run whose host is gone: both are an offer to pick
	// the answer up, and the row stays until the user answers it — Continue or Dismiss.
	interruptedStore.set({ messageId: row.messageId, ...(row.pause ? { pause: row.pause } : {}) })
}

/**
 * Where a dismissal is remembered.
 *
 * `meta`, beside the claim, because it is not a fact about the conversation: the answer really was
 * interrupted, and that stays in the log. What the user decided was "stop asking me about it".
 */
function interruptDismissedKey(conversationId: string): string {
	return `interrupt-dismissed.${conversationId}`
}

/** Leave an interrupted answer as it stopped: the offer was the question, and this is the answer. */
export function dismissInterrupted(): void {
	if (isAttached()) {
		void askHost({ type: 'dismissInterrupted' })
		return
	}
	const offer = interruptedStore.get()
	interruptedStore.set(null)
	if (!offer) return
	const conversationId = conversationStore.get().id
	void clearRun(conversationId)
	// Recorded, not just hidden: the fold still says `interrupted`, so a reload would otherwise ask
	// the same question again for ever.
	void writeMeta(interruptDismissedKey(conversationId), offer.messageId)
}

/**
 * The run on screen is waiting for the user to allow a site.
 *
 * Called by the document that raises the box, because only it knows whether Chrome had to be
 * asked at all: an origin that is already granted never waits. A reload then says what the run
 * was waiting for instead of only that it stopped (`core/run-pause.ts`).
 */
export function noteSiteAccessPause(tabId: number, url: string): void {
	const run = runStore.get()
	if (run.status !== 'streaming' || !run.messageId) return
	void writeRun({
		conversationId: conversationStore.get().id,
		status: 'paused',
		messageId: run.messageId,
		pause: { kind: 'site-access', tabId, url },
		updatedAt: now(),
	})
}

/** The site was granted, refused or timed out, so the run is working again. */
export function clearSiteAccessPause(): void {
	const run = runStore.get()
	if (run.status !== 'streaming' || !run.messageId) return
	void writeRun({
		conversationId: conversationStore.get().id,
		status: 'running',
		messageId: run.messageId,
		updatedAt: now(),
	})
}

/**
 * The title of a chat this window is not showing.
 *
 * The lock sentence names the chat when it can, because "open in another window" with no subject
 * leaves the user hunting. A header read is enough: the transcript is not needed to say a name.
 */
async function chatTitle(id: string): Promise<string | null> {
	try {
		const header = (await listChatHeaders()).find((entry) => entry.id === id)
		return header?.title ?? null
	} catch {
		return null
	}
}

/**
 * Take a chat this window was refused, and open it.
 *
 * Two situations wear the same lock, and both end here: another window holds a chat this one
 * asked for, or this window had a chat and the other window took it. In the second the
 * conversation is still in memory, so the claim is all that has to change.
 */
export async function takeOverChat(): Promise<void> {
	const lock = chatLockStore.get()
	if (!lock) return
	if (!(await claimForView(lock.conversationId, true))) return
	chatLockStore.set(null)
	if (isAttached()) {
		// The host already holds the chat (it is the only writer); this window is taking the *view*,
		// so all that is left is to show it. Asked before `loadConversationInto` because that would
		// load and commit into a log this document does not own.
		await askHost({ type: 'open', id: lock.conversationId })
		void writeOpenChatId(lock.conversationId)
		return
	}
	// **Always re-read, even when the chat is already the one on screen.** A window that had a chat
	// and lost it keeps its own copy in memory, and that copy stops being the conversation the
	// moment another window writes to it — which is exactly when a take-over happens. Showing the
	// stale copy is how two windows came to display one chat at two different states: the log said
	// three steps, the screen said one, and nothing looked wrong.
	await loadConversationInto(lock.conversationId)
	// Pending prompts of the chat we just took pick up where they left off.
	void drainQueue(runPort)
}

/**
 * Swap the transcript on screen for a saved one. The chat that was open stays in
 * history: it is flushed to the database before the switch, so picking an older chat
 * replaces the view without losing the current conversation.
 */
export async function openConversation(id: string): Promise<void> {
	if (isAttached()) {
		if (conversationStore.get().id === id) return
		// The claim is still this document's business: the host is the only *writer*, but which
		// window may show a chat is a fact about windows (`ARCHITECTURE.md` §6).
		if (await claimHolder(id)) {
			chatLockStore.set({ conversationId: id, title: await chatTitle(id), lost: false })
			return
		}
		if (!(await claimForView(id))) {
			chatLockStore.set({ conversationId: id, title: await chatTitle(id), lost: false })
			return
		}
		chatLockStore.set(null)
		await askHost({ type: 'open', id })
		// Which chat a window shows is this document's own fact, so it is written here.
		void writeOpenChatId(id)
		return
	}
	if (conversationStore.get().id === id) return
	// A chat another window is showing is refused rather than opened a second time. Two panels on
	// one chat are two writers to one log, which is not two views of a conversation — it is two
	// conversations interleaved, and the fold has no way to tell. The box names the fact and offers
	// Take over, which is the only way into a chat held by a window the user cannot reach.
	if (!hostOwned && (await claimHolder(id))) {
		chatLockStore.set({ conversationId: id, title: await chatTitle(id), lost: false })
		return
	}
	if (!(await loadConversationInto(id))) return
	// Pending prompts of the chat we just opened pick up where they left off.
	void drainQueue(runPort)
}

/**
 * Read one chat out of its log and make it the one on screen.
 *
 * The caller has already decided this window may have it: `openConversation` asked the claim and
 * `takeOverChat` took it by force. Everything here is the same for both, and it deliberately has
 * **no** "already open" shortcut — the in-memory copy is not the authority, the log is.
 *
 * Returns false when the id names no chat, so a caller can tell "nothing to swap to" from "swapped".
 */
async function loadConversationInto(id: string): Promise<boolean> {
	// Stop first, then swap. The aborted run's `finally` must not drain the old queue
	// into a conversation the panel is about to replace.
	setSwitchingConversation(true)
	try {
		stopGeneration()
		// Persist the outgoing transcript and queue before swapping the store, otherwise
		// the pending debounced save would fire against the conversation we are about to load.
		await flushPersistence()
		const stored = await loadConversation(id)
		if (!stored) return false
		// Claimed only now that the chat is known to exist: taking it releases the chat on screen,
		// and a load that turned out to be impossible must not leave the current one unclaimed.
		if (!(await claimForView(id))) {
			chatLockStore.set({ conversationId: id, title: stored.title, lost: false })
			return false
		}
		chatLockStore.set(null)
		// The answer's model, when today's settings still offer it, so the chat continues where it
		// left off; otherwise the default plus one notice saying why.
		const adopted = adoptLastModel(stored)
		commit(adopted.conversation)
		// The chat's own agent and skills are what the composer should show, not the ones the
		// panel happened to be holding.
		clearPendingSelection()
		bindPages(await loadPages(id))
		await loadQueueFor(id)
		// A pause belongs to the run the user stopped, not to a chat they open later.
		queuePausedStore.set(false)
		// A bound's offer and an interrupted answer belong to *this* chat, so they are restored
		// from the chat's own run row rather than cleared: a question the user has not answered
		// outlives the panel.
		await restoreRunState(adopted.conversation)
		// And the same for the page-access box, which names a page handle of the chat being
		// replaced; its Continue would add the page to the wrong conversation.
		await dismissPageAccess()
		addPageProblemStore.set(null)
		runStore.set({ status: 'idle', ...(adopted.notice ? { error: adopted.notice } : {}) })
		refreshContext()
		return true
	} finally {
		setSwitchingConversation(false)
	}
}

/**
 * Point a chat at the model that answered its last turn.
 *
 * A conversation has no single model — the user can switch it mid-chat, and each answer records
 * the one that produced it — so what reopening needs is the model the *next* turn should use. The
 * best answer is the one that answered last: that is the continuation the user expects.
 *
 * Two things can make that stale, and both are reported rather than silently replaced: the
 * provider was removed in Settings, or the server stopped serving that id. The chat then falls
 * back to today's default and says so once, so the next prompt does not fail with a different
 * error the user cannot connect to anything they did.
 */
function adoptLastModel(conversation: Conversation): { conversation: Conversation; notice?: RunError } {
	const last = [...conversation.messages].reverse().find((message) => message.role === 'assistant')
	const previous = last?.model
	if (!previous) return { conversation }
	// Read the name before the offered-check narrows `previous` away in its else branch.
	const previousModelId = previous.modelId
	const settings = settingsStore.get()

	// Offered first, adopted second. A chat's header and its last answer are usually the same
	// model, so "nothing to adopt" is the common case — and that equality used to return before
	// the check, which is how a model removed in Settings stayed on the chat and made every
	// prompt fail with the server's own `model not found`.
	if (isOfferedModel(settings.providers, previous)) {
		if (sameModel(conversation.model, previous)) return { conversation }
		return { conversation: rememberModel(conversation, previous) }
	}

	const fallback = resolveDefaultModel(settings.providers, settings.defaultModel)
	const adopted = sameModel(conversation.model, fallback) ? conversation : rememberModel(conversation, fallback)
	return {
		conversation: adopted,
		notice: {
			kind: 'unsupported',
			message: `The model that answered this chat (${previousModelId}) is no longer available, so ${
				fallback ? `“${fallback.modelId}”` : 'no model'
			} will be used instead. Pick a model in the composer.`,
			retryable: false,
		},
	}
}

/** Set the chat's model and record it, so history can name it and a reopen continues with it. */
function rememberModel(conversation: Conversation, model: ModelRef | null): Conversation {
	const updated: Conversation = { ...conversation, model, updatedAt: now() }
	commit(updated)
	persistChatEvents(updated, [{ type: 'chat.model', model }])
	return updated
}

export async function removeConversation(id: string): Promise<void> {
	if (isAttached()) {
		await askHost({ type: 'removeConversation', id })
		return
	}
	// The claim goes with the log: a row naming a chat that no longer exists is a lock on a chat
	// nobody can open, and it would outlive the only window that could have released it.
	if (!hostOwned) await releaseChatOf(id)
	await deleteConversation(id)
	// The run row is the chat's, so it goes with the chat exactly as its directory does.
	await clearRun(id)
	// The directory goes with the chat: it is the chat's place in the tree, and leaving it
	// behind would make `/var/chats` claim a chat that history no longer lists.
	await reconcileChatDirectories((await listChatHeaders()).map((header) => header.id))
	if (conversationStore.get().id === id) await newChat()
}

/**
 * Open the chat the panel was showing when it closed.
 *
 * The side panel is destroyed on close, so the chat on screen has to be written down.
 * Restoring is deliberately quiet: the transcript, its pages and its queue come back,
 * but a queue that still holds prompts starts **parked**, so reopening the panel never
 * spends a request without the user asking for it.
 */
export async function restoreLastConversation(): Promise<void> {
	const id = await readOpenChatId()
	if (isAttached()) {
		// The host owns the chat and the boot handshake already brought one in; all this window has
		// to do is say which chat it was showing. A chat another window holds is not taken quietly.
		if (id && conversationStore.get().id !== id && !(await claimHolder(id))) {
			await claimForView(id)
			await askHost({ type: 'open', id })
		}
		chatLockStore.set(null)
		return
	}
	if (!id || conversationStore.get().id === id) return

	// A chat the other window is showing is not restored, and the user is not asked about it:
	// opening a panel must never put a question on screen. This window opens a fresh chat, and its
	// remembered id stays where it is, so the next open — after the other window has closed — is
	// the one that brings the chat back.
	if (!hostOwned && (await claimHolder(id))) return

	const stored = await loadConversation(id)
	if (!stored) {
		// Deleted in Settings or from another window; the fresh chat stands.
		await clearOpenChatId()
		return
	}
	// The restore is an explicit act by this window's own history, so the chat is taken now.
	await claimForView(id)
	chatLockStore.set(null)

	// Continue with the model that answered this chat, exactly as opening it from history does.
	const adopted = adoptLastModel(stored)
	commit(adopted.conversation)
	clearPendingSelection()
	// A chat's pages live beside it, not on it: without them the chips disappear and any
	// page that never reached a turn would be orphaned in the database.
	bindPages(await loadPages(id))
	await loadQueueFor(id)
	// The question a run left behind — a bound's offer, or an answer whose host died — comes
	// back with the chat, because it is the row's and the row outlives the panel.
	await restoreRunState(adopted.conversation)
	runStore.set({ status: 'idle', ...(adopted.notice ? { error: adopted.notice } : {}) })
	// Park, do not drain: Continue is the user's decision, exactly like after a Stop.
	queuePausedStore.set(queueStore.get().length > 0)
	refreshContext()
}

export function setModel(ref: ModelRef): void {
	if (isAttached()) {
		void askHost({ type: 'setModel', ref })
		return
	}
	const conversation = conversationStore.get()
	const updated: Conversation = { ...conversation, model: ref, updatedAt: now() }
	commit(updated)
	persistChatEvents(updated, [{ type: 'chat.model', model: ref }])
	refreshContext()
}

/**
 * Add an attachment to the chat. Its block waits for the next turn: the page list
 * shows it immediately, but the prompt only grows when a user message carries it.
 */
export async function appendPage(page: PageSnapshot): Promise<void> {
	if (isAttached()) {
		await askHost({ type: 'appendPage', page })
		return
	}
	await savePage(page)
	bindPages([...pagesStore.get(), page])
	// A search result is captured for the model only, so it must not open the page list.
	if (isPageReference(page)) lastPageAddedStore.set(page.id)
	// The log records that the chat holds the page, and the frozen block it will send with it:
	// `history.jsonl` is then a complete account of the chat, not one that has to be joined
	// against a separate store to know what the model was given.
	persistChatEvents(conversationStore.get(), [
		{
			type: 'page.attached',
			pageId: page.id,
			handle: page.handle,
			kind: page.kind ?? 'page',
			title: page.title,
			url: page.url,
			block: page.block,
		},
	])
	refreshContext()
}

export function stopGeneration(): void {
	if (isAttached()) {
		void askHost({ type: 'stop' })
		return
	}
	// The loop lives in the harness now, so stopping is its own operation. Stopping means "stop
	// the loop", not "skip this answer": the queue stays parked until the user continues it.
	stopRun()
	if (queueStore.get().length > 0) queuePausedStore.set(true)
}

/** Resume the queue after a Stop (the Continue button). */
export function resumeQueue(): void {
	if (isAttached()) {
		void askHost({ type: 'resumeQueue' })
		return
	}
	queuePausedStore.set(false)
	interruptedStore.set(null)
	void drainQueue(runPort)
}

/* --------------------------------------------------------------- the model run */
/*
 * The loop itself — composing the request, streaming it, recording what happened — lives in
 * `../harness/run.ts`. It takes this document's `runPort`, so it can run from a document with
 * no panel once the harness document exists (`ARCHITECTURE.md` §5).
 */

/* ------------------------------------------------------------------- prompts */

/**
 * The tab to name in the prompt about to be sent.
 *
 * Read fresh rather than taken from `activeTabStore`, which only moves on tab events: after a
 * reload it can be a moment behind, and the note is about the moment the user pressed Submit.
 * A page the chat already holds is named by its handle, so the model reads what it has
 * instead of asking the user to add a second copy of it. A page from the same site is named
 * as a related one, which answers most "what does this cost on that site" questions without
 * opening a tab.
 */
async function promptTab(): Promise<PromptTab | undefined> {
	const tab = await refreshActiveTab()
	if (!tab) return undefined
	const note: PromptTab = { title: tab.title, url: tab.url }
	const attached = findAttachedPage(tab.url)
	// Whether the page answers decides what the note can promise. It is asked once here, and
	// the answer is what makes the difference between "read this file" and "ask the user".
	const live = await pageIsLive(tab.url)
	if (attached) {
		// A page whose tab still answers can be read as it is now, which is what makes a second
		// add unnecessary: the note names `/live/<handle>.md` and the turn carries one more clause.
		return live
			? { ...note, pageHandle: attached.handle, liveFile: livePath(attached.handle) }
			: { ...note, pageHandle: attached.handle }
	}
	const sameSite = findSameSitePage(tab.url)
	// The page on screen is not in this chat, but it is connected: its current text is a file
	// too, so the answer does not have to cost a new tab and a permission the user would be
	// asked for and could refuse. It beats the same-site hint, because an actual read is a
	// better answer than a suggestion — following a link inside a site lands exactly here.
	if (live) return { ...note, liveFile: liveTabPath() }
	return sameSite ? { ...note, siteHandle: sameSite.handle } : note
}

/**
 * Send a prompt, or queue it when the agent is busy. The queue is drained by the run
 * loop once it goes idle, so the panel can accept the next message while a local model
 * is still thinking.
 */
export async function submitPrompt(text: string, promptTemplateId?: string): Promise<void> {
	const content = text.trim()
	if (!content) return
	// Read the tab before the branch below. A queued prompt runs minutes later, so the note has
	// to describe what the user was looking at when they pressed Submit, not what replaced it.
	const tab = await promptTab()
	// The agent and skills are frozen the same way: a queued prompt must run with the ones the
	// composer showed when it was sent, and a choice the user reverted costs no log line.
	const agent = pendingAgentStore.get()
	const skills = pendingSkillsStore.get()
	if (isAttached()) {
		// The host runs the turn, but the tab is *this* document's fact — an offscreen document has
		// no window and would name the wrong page. So the panel reads it and sends it along.
		await askHost({
			type: 'submit',
			text: content,
			...(promptTemplateId ? { promptTemplateId } : {}),
			...(tab ? { tab } : {}),
			...(agent !== undefined ? { agent } : {}),
			...(skills !== undefined ? { skills } : {}),
		})
		return
	}
	await deliverPrompt(content, promptTemplateId, { ...(tab ? { tab } : {}), agent, skills })
}

/**
 * The half below `promptTab`, which a host can call with a selection the panel computed.
 *
 * Split out because the two halves have different owners: the tab note belongs to the document the
 * user is looking at, and the turn belongs to whoever owns the log.
 */
export async function deliverPrompt(
	text: string,
	promptTemplateId: string | undefined,
	selection: TurnSelection,
): Promise<void> {
	const content = text.trim()
	if (!content) return
	const { tab, agent, skills } = selection
	// Typing and sending is an explicit intent to keep the loop moving.
	queuePausedStore.set(false)
	// A new prompt is the answer to an interrupted one, so the offer goes with it.
	interruptedStore.set(null)

	if (isDraining() || runStore.get().status !== 'idle') {
		await enqueuePrompt(conversationStore.get().id, content, {
			promptTemplateId,
			tab,
			...(agent !== undefined ? { agent } : {}),
			...(skills !== undefined ? { skills } : {}),
		})
		// The run may have gone idle while the queue write was in flight, and its own
		// drain has already passed. Ask for another pass; a live drain ignores this.
		void drainQueue(runPort)
		return
	}

	await startTurn(runPort, content, { promptTemplateId, tab, agent, skills })
}

/** Remove the last assistant answer and generate it again from the same user turn. */
export async function regenerate(): Promise<void> {
	if (isAttached()) {
		await askHost({ type: 'regenerate' })
		return
	}
	if (isDraining() || runStore.get().status !== 'idle') return
	interruptedStore.set(null)
	const conversation = conversationStore.get()
	const messages = [...conversation.messages]

	while (messages.length > 0 && messages[messages.length - 1]?.role !== 'assistant') messages.pop()
	if (messages.length === 0) return
	messages.pop()
	if (messages.length === 0 || messages[messages.length - 1]?.role !== 'user') return

	const assistantMessage: ChatMessage = {
		id: createId('msg'),
		role: 'assistant',
		parts: [],
		createdAt: now(),
		status: 'streaming',
	}
	const next: Conversation = { ...conversation, messages: [...messages, assistantMessage], updatedAt: now() }
	commit(next)
	// Regenerating does not edit history: it says which answers left the chat and starts a new
	// one. The folded transcript drops them because the log says so, not because they were erased.
	const kept = new Set(messages.map((message) => message.id))
	persistChatEvents(next, [
		{
			type: 'message.retracted',
			messageIds: conversation.messages.filter((message) => !kept.has(message.id)).map((message) => message.id),
		},
		{ type: 'message.started', messageId: assistantMessage.id, createdAt: assistantMessage.createdAt },
	])
	await runTurn(runPort, assistantMessage.id)
}

/**
 * Continue an answer that stopped at one of its bounds.
 *
 * A new run over the same message, so both bounds start again: if the step limit is 6, the
 * user gets 6 more tool calls before being asked once more, and the clock starts again at the
 * next first token. The calls already made are replayed from the transcript, so continuing
 * costs no repeated work.
 */
export async function continueRun(): Promise<void> {
	if (isAttached()) {
		await askHost({ type: 'continue' })
		return
	}
	runLimitStore.set(null)
	interruptedStore.set(null)
	if (isDraining() || runStore.get().status !== 'idle') {
		// Only reachable if something else grabbed the run first. Say so rather than
		// dropping the click on the floor.
		runStore.set({
			status: 'idle',
			error: {
				kind: 'invalid-request',
				message: 'Another run is still finishing. Try again in a moment.',
				retryable: false,
			},
		})
		return
	}
	const conversation = conversationStore.get()
	const last = [...conversation.messages].reverse().find((message) => message.role === 'assistant')
	if (!last || last.status === 'aborted') return
	await runTurn(runPort, last.id, { resume: true })
}

/** Leave the answer as it stopped: the bound stands, and the banner goes away. */
export function cancelRunLimit(): void {
	if (isAttached()) {
		void askHost({ type: 'cancelRunLimit' })
		return
	}
	runLimitStore.set(null)
	// The question was the chat's, so dismissing it is a write, not a memory change.
	void clearRun(conversationStore.get().id)
}

/* ----------------------------------------------------------------- compaction */

/** Compact on demand from the context panel. */
export async function compactNow(): Promise<void> {
	if (isAttached()) {
		await askHost({ type: 'compact' })
		return
	}
	if (isDraining() || runStore.get().status !== 'idle') return
	const settings = settingsStore.get()
	const conversation = conversationStore.get()
	runStore.set({ status: 'compacting' })
	try {
		const selection = resolveSelection(settings, conversation)
		// Compaction is a model call of its own, so it needs the same gate a turn does.
		await ensureProviderReachable(selection.provider)
		const compacted = await summarize(runPort, conversation, settings, selection)
		commit(compacted)
	} catch (error) {
		const appError = toAppError(error)
		runStore.set({
			status: 'idle',
			error: { kind: appError.kind, message: appError.message, retryable: appError.retryable },
		})
		return
	}
	runStore.set({ status: 'idle' })
	refreshContext()
	void drainQueue(runPort)
}

/* ------------------------------------------------------------------ helpers */

/** Dismiss the error banner without starting a new run. */
export function clearRunError(): void {
	if (isAttached()) {
		void askHost({ type: 'clearRunError' })
		return
	}
	const state = runStore.get()
	if (!state.error) return
	runStore.set({ ...state, error: undefined })
}
