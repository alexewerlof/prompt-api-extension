import { generateText, isStepCount, streamText } from 'ai'
import type { ModelMessage, StopCondition, ToolSet } from 'ai'
import type {
	ChatMessage,
	AppSettings,
	Conversation,
	ConversationSummary,
	MessagePart,
	ModelRef,
	PageRefPart,
	PageSnapshot,
	PromptTab,
	ProviderSettings,
	Usage,
} from '../core/types'
import { Store } from '../core/store'
import { createId, now } from '../core/util'
import {
	getProvider,
	hasEnabledTools,
	isOfferedModel,
	normalizeSettings,
	resolveDefaultModel,
	thinkingForModel,
} from '../core/settings'
import { agentSteps, effectiveBuiltInTools, resolveAgent, resolveAgentId } from '../core/agents'
import { selectSkills } from '../core/skills'
import { builtInSystemPrompt } from '../vfs/usr/share'
import { agentsStore } from './agents'
import { defaultEnabledSkills, skillsStore } from './skills'
import { buildContext, messageText, type ContextPart } from '../core/context/assembly'
import { buildSummaryPrompt, planCompaction, usageRatio } from '../core/context/compaction'
import { createBudget, estimateTokens, type TokenBudget } from '../core/context/tokens'
import { createRunClock, type RunLimit } from '../core/run-limit'
import type { ChatEventBody } from '../core/log/events'
import { buildTools, hasPageTools, toolDefinitionTokens, type ToolContext } from '../browser/tools'
import { getModelInfo, modelContextWindow, normalizeThinking, type ModelInfo } from '../providers/catalog'
import { AppError, toAppError } from '../providers/errors'
import { buildProviderOptions, createLanguageModel } from '../providers/registry'
import { ensureProviderReachable } from '../providers/probe'
import { settingsStore } from './settings'
import {
	requestApproval,
	recordToolTab,
	attachTabForTool,
	dismissPageAccess,
	pageIsLive,
	refreshActiveTab,
} from './browser'
import { runShellCommand } from './fs/shell'
import { ensureChatDirectory, reconcileChatDirectories, readText } from './fs/fs'
import { rememberNote } from './fs/memory'
import { livePath, liveTabPath } from '../core/fs/live'
import { USER_SYSTEM_PROMPT_PATH } from '../core/fs/locations'
import { USER_ACCESS } from '../core/fs/mode'
import { groupConversationTab } from './tab-group'
import { buildMcpTools, enabledMcpServers, mcpWarningsStore, type McpToolBundle } from './mcp'
import { deleteConversation, loadConversation, loadPages, savePage } from './database'
import { listChatHeaders } from './db/chats'
import { allocateChatId } from './db/chat-id'
import { flushChatLog, persistChatEvents } from './chat-log'
import { clearOpenChatId, readOpenChatId, writeOpenChatId } from './panel-state'
import {
	bindPages,
	findAttachedPage,
	findSameSitePage,
	isPageReference,
	lastPageAddedStore,
	pagesStore,
	pendingPages,
} from './pages'
import {
	bindQueue,
	enqueuePrompt,
	flushQueuePersistence,
	loadQueueFor,
	queueStore,
	restorePromptFront,
	takeNextQueuedPrompt,
} from './queue'
import { addPageProblemStore, pendingAgentStore, pendingSkillsStore } from './composer'

/** Drop a pending agent or skills choice, so the chat on screen is what the composer shows. */
function clearPendingSelection(): void {
	pendingAgentStore.set(undefined)
	pendingSkillsStore.set(undefined)
}

/* --------------------------------------------------------------------- state */

export type RunStatus = 'idle' | 'streaming' | 'compacting'

/** What a failed or refused run reports to the panel. */
export interface RunError {
	kind: string
	message: string
	retryable: boolean
	hint?: string
}

export interface RunState {
	status: RunStatus
	error?: RunError
	startedAt?: number
	firstTokenAt?: number
	finishedAt?: number
	outputTokens?: number
	tokensPerSecond?: number
	steps?: number
}

export interface ContextSnapshot {
	parts: ContextPart[]
	usedTokens: number
	contextWindow: number
	compactionAt: number
	ratio: number
	budget: TokenBudget | null
}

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
export const contextStore = new Store<ContextSnapshot>({
	parts: [],
	usedTokens: 0,
	contextWindow: 0,
	compactionAt: 0,
	ratio: 0,
	budget: null,
})

let activeController: AbortController | null = null
/** True while `drainQueue` owns the run loop, so a nested turn does not drain twice. */
let draining = false
/** True while the panel is swapping conversations; no run may start in that window. */
let switchingConversation = false
/**
 * Set when the user stops the loop with prompts still queued. The next prompt only
 * starts when they press Continue, so Stop is not a "run everything" button.
 */
export const queuePausedStore = new Store(false)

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
	// Which chat was on screen is not part of any chat, so it is written on its own. The
	// guard keeps a run's many commits from writing the same id again.
	if (conversation.id !== rememberedChatId) {
		rememberedChatId = conversation.id
		void writeOpenChatId(conversation.id)
	}
}

/** Wait for every log line queued so far, and for the prompt queue's own writes. */
export async function flushPersistence(): Promise<void> {
	await Promise.all([flushChatLog(), flushQueuePersistence()])
}

/** Chat whose id is already in storage; the panel restores it on its next load. */
let rememberedChatId: string | null = null

function patchMessage(
	conversation: Conversation,
	messageId: string,
	update: (message: ChatMessage) => ChatMessage,
): Conversation {
	return {
		...conversation,
		updatedAt: now(),
		messages: conversation.messages.map((message) => (message.id === messageId ? update(message) : message)),
	}
}

/**
 * The work an answer has done so far.
 *
 * A continued answer adds a run to the one that hit the tool-step cap, so its numbers are
 * totals: the group above the answer describes the whole answer, not the last segment.
 */
function workOf(
	message: ChatMessage,
	durationMs: number,
	steps: number,
	continued = false,
): Pick<ChatMessage, 'steps' | 'durationMs'> {
	if (!continued) return { steps, durationMs }
	return {
		steps: (message.steps ?? 0) + steps,
		durationMs: (message.durationMs ?? 0) + durationMs,
	}
}

/* ------------------------------------------------------------ model selection */

interface Selection {
	ref: ModelRef
	provider: ProviderSettings
	info: ModelInfo
}

function resolveSelection(settings = settingsStore.get(), conversation = conversationStore.get()): Selection {
	const wanted = conversation.model ?? settings.defaultModel
	if (!wanted) throw new AppError('unsupported', 'Add a provider in Settings to get a model.')
	// Read the name before the offered-check narrows `wanted` away in its else branch.
	const wantedModelId = wanted.modelId
	// A chat remembers the model that answered it and the provider's list can change under it —
	// a model unticked in Settings, or an id edited in the dev sandbox's `.env`. An id the
	// provider no longer offers is refused here, with a sentence naming the composer, because the
	// alternative is the server's own `model not found` 400, which names nothing the user can act
	// on and leaves a request on the wire that could only fail.
	if (!isOfferedModel(settings.providers, wanted)) {
		throw new AppError(
			'unsupported',
			`The model this chat uses (${wantedModelId}) is no longer offered. Pick another model in the composer.`,
		)
	}
	const provider = getProvider(settings, wanted.providerId)
	if (!provider)
		throw new AppError('unsupported', 'The selected provider was removed. Pick another model in the composer.')
	return { ref: wanted, provider, info: getModelInfo(wanted.modelId) }
}

/** The window for one selection: the user's override, else the server's figure, else the catalog. */
function windowFor(selection: Selection): number {
	return modelContextWindow(selection.provider, selection.ref.modelId)
}

/* ------------------------------------------------------------- context meter */

function publishContext(
	conversation: Conversation,
	settings = settingsStore.get(),
	selection?: Selection,
	/** Simpler override for the case where every selected tool source failed to load. */
	toolsEnabledOverride?: boolean,
): { messages: ModelMessage[]; system: string; parts: ContextPart[]; budget: TokenBudget; totalTokens: number } {
	const resolved = selection ?? resolveSelectionQuietly(settings, conversation)
	const contextWindow = resolved ? windowFor(resolved) : 8192
	// The agent decides which tools this chat may offer, so the meter, the request and the
	// page-add gate all read the same intersection rather than the user's whole set. Every chat
	// resolves to one — the default is the built-in `Ask` — so the prompt always names who answers.
	const agent = resolveAgent(agentsStore.get(), conversation.agent)
	const tools = effectiveBuiltInTools(settings, agent)
	// A skill is a file, so a turn without the shell cannot use one: the block would name paths
	// nothing could open, which is a handle with no reader.
	const skills = hasPageTools(tools)
		? selectSkills(skillsStore.get(), conversation.skills ?? defaultEnabledSkills())
		: []
	// Must match the submit path: a model with tools enabled but none of them available
	// cannot act on a page outline either.
	const toolsEnabled = toolsEnabledOverride ?? hasEnabledTools(settings)
	const budget = createBudget(
		contextWindow,
		settings.context.outputReserveRatio,
		settings.context.compactionThreshold,
	)
	const assembled = buildContext({
		conversation,
		// The shared prompt is the file in the bundle, and the user's own `~/system.md` is appended
		// after it, read once when the run started.
		systemPrompt: composedSystemPrompt(),
		pages: pagesStore.get(),
		toolsEnabled,
		// The same ids the request will offer, so the meter counts the schemas that actually travel.
		toolsTokens: toolsEnabled ? toolDefinitionTokens(tools) : 0,
		mcpServers: enabledMcpServers(settings.tools.mcp).map((server) => server.label),
		agent,
		skills,
	})

	contextStore.set({
		parts: assembled.parts,
		usedTokens: assembled.totalTokens,
		contextWindow,
		compactionAt: budget.compactionAt,
		ratio: usageRatio(assembled.totalTokens, contextWindow),
		budget,
	})

	return {
		messages: assembled.messages,
		system: assembled.system,
		parts: assembled.parts,
		budget,
		totalTokens: assembled.totalTokens,
	}
}

function resolveSelectionQuietly(
	settings = settingsStore.get(),
	conversation = conversationStore.get(),
): Selection | null {
	try {
		return resolveSelection(settings, conversation)
	} catch {
		return null
	}
}

/** Recompute the context meter (called on every conversation or settings change). */
export function refreshContext(): void {
	const selection = resolveSelectionQuietly()
	if (!selection) return
	publishContext(conversationStore.get(), settingsStore.get(), selection)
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
	const conversation = conversationStore.get()
	if (conversation.id !== PENDING_CHAT_ID) return
	const id = await allocateChatId()
	conversationStore.set({ ...conversation, id })
	// The queue was bound to the placeholder at load time; nothing can be in it yet.
	bindQueue(id)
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
	const id = await allocateChatId()
	stopGeneration()
	const settings = settingsStore.get()
	const previous = conversationStore.get()
	const conversation = createConversation(previous.model ?? settings.defaultModel, id)
	commit(conversation)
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
	// A bound's offer belongs to the answer that hit it, not to a chat opened afterwards.
	runLimitStore.set(null)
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
 * Swap the transcript on screen for a saved one. The chat that was open stays in
 * history: it is flushed to the database before the switch, so picking an older chat
 * replaces the view without losing the current conversation.
 */
export async function openConversation(id: string): Promise<void> {
	if (conversationStore.get().id === id) return
	// Stop first, then swap. The aborted run's `finally` must not drain the old queue
	// into a conversation the panel is about to replace.
	switchingConversation = true
	try {
		stopGeneration()
		// Persist the outgoing transcript and queue before swapping the store, otherwise
		// the pending debounced save would fire against the conversation we are about to load.
		await flushPersistence()
		const stored = await loadConversation(id)
		if (!stored) return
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
		// Same for a bound's offer: it names an answer on another transcript.
		runLimitStore.set(null)
		// And the same for the page-access box, which names a page handle of the chat being
		// replaced; its Continue would add the page to the wrong conversation.
		await dismissPageAccess()
		addPageProblemStore.set(null)
		runStore.set({ status: 'idle', ...(adopted.notice ? { error: adopted.notice } : {}) })
		refreshContext()
	} finally {
		switchingConversation = false
	}
	// Pending prompts of the chat we just opened pick up where they left off.
	void drainQueue()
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

function sameModel(a: ModelRef | null, b: ModelRef | null): boolean {
	if (!a || !b) return a === b
	return a.providerId === b.providerId && a.modelId === b.modelId
}

/** Set the chat's model and record it, so history can name it and a reopen continues with it. */
function rememberModel(conversation: Conversation, model: ModelRef | null): Conversation {
	const updated: Conversation = { ...conversation, model, updatedAt: now() }
	commit(updated)
	persistChatEvents(updated, [{ type: 'chat.model', model }])
	return updated
}

export async function removeConversation(id: string): Promise<void> {
	await deleteConversation(id)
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
	if (!id || conversationStore.get().id === id) return

	const stored = await loadConversation(id)
	if (!stored) {
		// Deleted in Settings or from another window; the fresh chat stands.
		await clearOpenChatId()
		return
	}

	// Continue with the model that answered this chat, exactly as opening it from history does.
	const adopted = adoptLastModel(stored)
	commit(adopted.conversation)
	clearPendingSelection()
	// A chat's pages live beside it, not on it: without them the chips disappear and any
	// page that never reached a turn would be orphaned in the database.
	bindPages(await loadPages(id))
	await loadQueueFor(id)
	runStore.set({ status: 'idle', ...(adopted.notice ? { error: adopted.notice } : {}) })
	// Park, do not drain: Continue is the user's decision, exactly like after a Stop.
	queuePausedStore.set(queueStore.get().length > 0)
	refreshContext()
}

export function setModel(ref: ModelRef): void {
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
	activeController?.abort()
	// Stopping means "stop the loop", not "skip this answer": keep the queue parked
	// until the user explicitly continues it. With nothing queued there is nothing to
	// pause, so the flag stays out of the way.
	if (queueStore.get().length > 0) queuePausedStore.set(true)
}

/** Resume the queue after a Stop (the Continue button). */
export function resumeQueue(): void {
	queuePausedStore.set(false)
	void drainQueue()
}

/* --------------------------------------------------------------- the model run */

const toolContext: ToolContext = {
	getPages: () => pagesStore.get(),
	getConversationId: () => conversationStore.get().id,
	findPageByUrl: (url) => findAttachedPage(url),
	remember: (text) => rememberNote(text),
	requestApproval,
	onToolTab: recordToolTab,
	attachTab: attachTabForTool,
	runShell: runShellCommand,
}

interface RunOptions {
	/** True when retrying after a context overflow, so we do not loop forever. */
	retried?: boolean
	/**
	 * True when continuing an answer that hit the tool-step cap: keep its parts and add to
	 * the same message instead of starting a second bubble.
	 */
	resume?: boolean
}

/**
 * Report a failed model call without turning it into an extension error.
 *
 * `streamText` defaults `onError` to `console.error(error)`, so every provider failure was
 * logged as a raw `TypeError: Failed to fetch` next to the error part the user was already
 * reading — and Chrome lists a panel's console errors on `chrome://extensions` → Errors as
 * failures of the extension itself, which reads as a crash in a build that is behaving
 * exactly as designed. The error part is the report; this is the one breadcrumb a developer
 * needs, at a level Chrome does not treat as a defect.
 */
function reportProviderFailure(error: unknown): void {
	const appError = toAppError(error)
	// A run the user stopped ended the way they asked it to.
	if (appError.kind === 'aborted') return
	console.warn('[lbai] provider call failed:', appError.kind, appError.message)
}

/**
 * The user's own instructions: `~/system.md`, read once when a run starts.
 *
 * A file rather than a setting, and read once per run rather than per step: it is part of the
 * prompt prefix, so re-reading it inside a run could change the bytes between two steps and
 * throw away the provider's cache. Nothing generated — a date, the open tab — is added here for
 * the same reason; the open-tab note rides its own user message instead.
 *
 * The file is created by `initFilesystem` at `0640 user:user`, so `lm` can read it and cannot
 * write it: a page that talks the model into one write cannot gain permanent instruction
 * authority, and `remember` cannot reach it because it takes no path. An empty or missing file
 * is simply no extra instructions, never a failed run.
 */
let userSystemPrompt = ''

async function loadUserSystemPrompt(): Promise<void> {
	try {
		userSystemPrompt = (await readText(USER_SYSTEM_PROMPT_PATH, USER_ACCESS)).trim()
	} catch {
		userSystemPrompt = ''
	}
}

/** The request's system prompt: the shipped contract first, then whatever the user wrote. */
function composedSystemPrompt(): string {
	return userSystemPrompt ? `${builtInSystemPrompt}\n\n${userSystemPrompt}` : builtInSystemPrompt
}

async function runTurn(assistantId: string, options: RunOptions = {}): Promise<void> {
	// Read once, before the first request of the run: the prompt prefix must not change between
	// two steps of one answer.
	await loadUserSystemPrompt()
	const settings = normalizeSettings(settingsStore.get())
	const controller = new AbortController()
	activeController = controller
	const startedAt = now()
	let firstTokenAt: number | undefined
	/**
	 * The time bound's clock, started at the first output token rather than at `startedAt`.
	 *
	 * Everything before that token is the server's time — loading a model, processing the prompt,
	 * finishing a download — and stopping a run for it would penalise an agent that had not yet
	 * done anything. Approval waits are excluded too (see the `requestApproval` override below).
	 */
	const runClock = createRunClock()
	/** Mark the first thing the model produced, which is when the clock starts. */
	const markFirstToken = () => {
		if (firstTokenAt) return
		const at = now()
		firstTokenAt = at
		runClock.start(at)
	}
	let steps = 0
	let usage: Usage = { inputTokens: 0, outputTokens: 0, exact: false }
	/** Output tokens this run wrote, which is what the panel's token rate describes. */
	let runOutputTokens = 0

	runStore.set({ status: 'streaming', startedAt })
	// A new run answers the old offer: the banner must not survive into this one.
	runLimitStore.set(null)

	let working = conversationStore.get()
	const assistantMessage = working.messages.find((message) => message.id === assistantId)
	if (!assistantMessage) {
		runStore.set({ status: 'idle' })
		return
	}
	// A continued answer adds a run to the one that hit a bound, so its token figures
	// are totals, the same way its steps and duration are (see `workOf`). Seeding from the message
	// keeps the answer's usage describing the whole answer rather than its last segment.
	if (options.resume && assistantMessage.usage) usage = { ...assistantMessage.usage }
	// The user can open another conversation from history while this one streams. Once
	// that happens the run must not push its own transcript back into the panel: it
	// persists to the database instead, so the partial answer is still there later.
	const runConversationId = working.id
	const isCurrentConversation = () => conversationStore.get().id === runConversationId
	/**
	 * The panel shows a run for its own chat; a run for a chat the user has left only writes.
	 * The log is appended either way — that is why leaving the chat mid-answer cannot lose it.
	 */
	const commitRun = (conversation: Conversation) => {
		if (isCurrentConversation()) commit(conversation)
	}
	/** Append lines to this chat's log, in the order the run produced them. */
	const log = (bodies: readonly ChatEventBody[]) => persistChatEvents(working, bodies)
	/** The user message this run answers; a continued answer keeps the same one. */
	const turnId = (() => {
		const index = working.messages.findIndex((message) => message.id === assistantId)
		for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
			const message = working.messages[cursor]
			if (message?.role === 'user') return message.id
		}
		return assistantId
	})()
	/** Set when this run hands control to a retried run, which owns the run state. */
	let delegated = false
	/** Declared here so `finally` closes the clients even when the run throws early. */
	let mcpBundle: McpToolBundle | null = null

	// A continued answer keeps the tool calls it already ran: they are replayed from the
	// transcript, so the new segment adds to the same bubble instead of repeating them.
	if (options.resume) {
		working = patchMessage(working, assistantId, (message) => ({ ...message, status: 'streaming' }))
		commitRun(working)
	}

	/**
	 * The answer's parts, as the panel shows them while the run streams.
	 *
	 * Declared outside the `try` because the error paths finish the log: an answer that throws
	 * still has the paragraphs it managed to write, and they must be recorded rather than lost
	 * with the exception.
	 */
	const parts: MessagePart[] = options.resume ? [...assistantMessage.parts] : []
	/** Parts that were already on screen when this run started. */
	const seeded = parts.length
	/**
	 * Index of the first part this run has not written yet.
	 *
	 * A part is a line when it stops growing — when a tool call follows it, when its reasoning
	 * trace ends, or when the run does — so the log holds one line per finished part rather than
	 * one per delta.
	 */
	let logged = parts.length
	const logParts = (partial = false) => {
		const bodies: ChatEventBody[] = []
		for (; logged < parts.length; logged += 1) {
			const part = parts[logged]
			// A tool call is logged as its call and its result; a page reference belongs to the
			// user message that claimed it, which `turn.started` already recorded.
			if (!part || part.type === 'tool-call' || part.type === 'page-ref') continue
			bodies.push({
				type: 'part.appended',
				messageId: assistantId,
				index: logged,
				part: { ...part },
				...(partial && logged === parts.length - 1 ? { partial: true } : {}),
			})
		}
		log(bodies)
	}

	try {
		const selection = resolveSelection(settings, working)

		// Before anything spends the key, ask whether anyone is there. The compaction below is
		// itself a model call, so a gate placed after it would leak the token it exists to protect.
		await ensureProviderReachable(selection.provider, { signal: controller.signal })

		// The chat remembers the model its next turn will use, so history can name it and a
		// reopened chat continues with the same one. A switch mid-chat is a new fact, not an
		// edit, so it is a log line rather than a change to anything already written.
		if (!sameModel(working.model, selection.ref)) {
			working = { ...working, model: selection.ref, updatedAt: now() }
			commitRun(working)
			log([{ type: 'chat.model', model: selection.ref }])
		}

		let context = publishContext(working, settings, selection)

		// Pre-flight compaction: summarize before spending a request that would overflow.
		if (context.totalTokens > context.budget.compactionAt) {
			const compacted = await summarize(working, settings, selection)
			working = compacted
			commitRun(working)
			context = publishContext(working, settings, selection)
		}

		const thinking = normalizeThinking(thinkingForModel(selection.provider, selection.ref.modelId), selection.info)
		const model = await createLanguageModel(selection.provider, selection.ref.modelId)

		const toolsEnabled = hasEnabledTools(settings)
		/**
		 * The tools of this run, bound to the chat it answers. `getConversationId` is fixed
		 * rather than read live: the user can open another chat while this one streams, and a
		 * memory saved or a tab opened a second later still belongs to this run.
		 */
		const runTools: ToolContext = {
			...toolContext,
			getConversationId: () => runConversationId,
			// An approval is the run waiting on the user, not the model working, so the time bound
			// stops counting while the question is on screen. Without this a slow answer would spend
			// the answer's whole budget on a dialog the model never asked for.
			requestApproval: async (toolCallId, toolName, input, signal) => {
				runClock.pause(now())
				try {
					return await requestApproval(toolCallId, toolName, input, signal)
				} finally {
					runClock.resume(now())
				}
			},
			onToolTab: (toolCallId, tabId) => {
				recordToolTab(toolCallId, tabId)
				// A tab a tool opened is the extension's doing, not the user's: grouping it keeps
				// this chat's transient tabs apart from everything they opened themselves.
				void groupConversationTab(tabId, runConversationId)
			},
		}
		const agent = resolveAgent(agentsStore.get(), working.agent)
		const narrowedTools = effectiveBuiltInTools(settings, agent)
		// Same rule as `publishContext`: no shell, no skills — the block would name files the
		// request cannot open.
		const skills = hasPageTools(narrowedTools)
			? selectSkills(skillsStore.get(), working.skills ?? defaultEnabledSkills())
			: []
		const builtInTools = buildTools(runTools, narrowedTools)

		// MCP servers connect per turn: a server edited in Settings must never keep
		// serving yesterday's tools. Failures become warnings, never exceptions.
		mcpWarningsStore.set([])
		mcpBundle = await buildMcpTools(runTools, settings.tools.mcp, controller.signal)
		mcpWarningsStore.set(mcpBundle?.warnings ?? [])

		const tools: ToolSet = { ...builtInTools, ...(mcpBundle?.tools ?? {}) }
		if (Object.keys(tools).length === 0 && toolsEnabled) {
			// Nothing could be loaded, so the page index in the prompt cannot be acted on.
			context = publishContext(working, settings, selection, false)
		}

		// The two bounds on this run. A bound that is switched off contributes no condition at all;
		// when both are off the predicate below never fires, so the loop runs until the model stops
		// asking for tools and only Stop ends it. That is the state Settings warns about.
		const maxToolSteps = agentSteps(agent, settings.context.maxToolSteps)
		const maxRunSeconds = settings.context.maxRunSeconds
		const maxRunMs = settings.context.timeLimitEnabled ? maxRunSeconds * 1000 : 0
		/** Set when the clock is what stopped the loop, so the banner names the bound that ran out. */
		let timeLimitHit = false
		const stopConditions: StopCondition<ToolSet>[] = []
		if (settings.context.stepLimitEnabled) stopConditions.push(isStepCount(maxToolSteps))
		if (maxRunMs > 0) {
			stopConditions.push(() => {
				// Checked between steps, like the step cap: a step that is streaming is left to finish,
				// so a continuation never starts from half a sentence.
				if (runClock.elapsed(now()) < maxRunMs) return false
				timeLimitHit = true
				return true
			})
		}
		// What the model is about to be asked. The assembled system prompt exists nowhere else,
		// and a later settings or memory change must not rewrite what an earlier turn received.
		log([
			{
				type: 'request.sent',
				turnId,
				model: selection.ref,
				system: context.system,
				parts: context.parts.map((part) => ({ id: part.id, label: part.label, tokens: part.tokens })),
				tools: Object.keys(tools),
				...(agent ? { agent: agent.id } : {}),
				...(skills.length > 0 ? { skills: skills.map((skill) => skill.id) } : {}),
				...(selection.provider.maxOutputTokensOverride
					? { maxOutputTokens: selection.provider.maxOutputTokensOverride }
					: {}),
				thinking,
			},
		])
		const result = streamText({
			model,
			system: context.system,
			messages: context.messages,
			tools: Object.keys(tools).length > 0 ? tools : undefined,
			stopWhen: stopConditions.length > 0 ? stopConditions : () => false,
			// No temperature: the server's own default is the only one in play, so the request
			// leaves the field out. The output cap is the provider's override, if it has one.
			maxOutputTokens: selection.provider.maxOutputTokensOverride,
			providerOptions: buildProviderOptions(selection.provider, selection.ref.modelId, thinking, selection.info),
			abortSignal: controller.signal,
			// Without this the SDK logs the raw failure with `console.error`, which Chrome's
			// extension error page attributes to the panel (see `reportProviderFailure`).
			onError: ({ error }) => reportProviderFailure(error),
		})

		const updateParts = () => {
			working = patchMessage(working, assistantId, (message) => ({
				...message,
				parts: [...parts],
				model: selection.ref,
			}))
			commitRun(working)
		}

		// Text deltas can arrive dozens of times per second. Committing each one would
		// re-render the whole markdown tree per token, so coalesce them; tool and status
		// events commit immediately because they change the message structure.
		let flushTimer: ReturnType<typeof setTimeout> | null = null
		let lastFlush = 0
		const COMMIT_INTERVAL_MS = 50

		const flushSoon = () => {
			if (flushTimer) return
			const elapsed = now() - lastFlush
			if (elapsed >= COMMIT_INTERVAL_MS) {
				lastFlush = now()
				updateParts()
				return
			}
			flushTimer = setTimeout(() => {
				flushTimer = null
				lastFlush = now()
				updateParts()
			}, COMMIT_INTERVAL_MS - elapsed)
		}

		const flushNow = () => {
			if (flushTimer) {
				clearTimeout(flushTimer)
				flushTimer = null
			}
			lastFlush = now()
			updateParts()
		}

		const appendText = (text: string) => {
			const last = parts[parts.length - 1]
			if (last?.type === 'text') last.text += text
			else parts.push({ type: 'text', text })
		}

		for await (const event of result.fullStream) {
			if (controller.signal.aborted) break
			switch (event.type) {
				case 'text-delta': {
					markFirstToken()
					appendText(event.text)
					flushSoon()
					break
				}
				case 'reasoning-delta': {
					markFirstToken()
					const last = parts[parts.length - 1]
					if (last?.type === 'reasoning') last.text += event.text
					else parts.push({ type: 'reasoning', text: event.text })
					flushSoon()
					break
				}
				case 'reasoning-end': {
					const last = parts[parts.length - 1]
					if (last?.type === 'reasoning' && startedAt) last.durationMs = now() - startedAt
					// The trace is finished, so it is a line; the answer that follows starts a new one.
					logParts()
					flushNow()
					break
				}
				case 'tool-call': {
					// A tool call is output too: a model that opens with one has started working, so the
					// clock runs from here when nothing was streamed before it.
					markFirstToken()
					// Whatever text came before the call is a finished part.
					logParts()
					const info = mcpBundle?.info.get(event.toolName)
					parts.push({
						type: 'tool-call',
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						input: event.input,
						state: 'running',
						label: info?.label,
						server: info?.server,
					})
					log([
						{
							type: 'tool.call',
							messageId: assistantId,
							toolCallId: event.toolCallId,
							toolName: event.toolName,
							input: event.input,
							...(info?.label ? { label: info.label } : {}),
							...(info?.server ? { server: info.server } : {}),
						},
					])
					flushNow()
					break
				}
				case 'tool-result': {
					const target = parts.find(
						(part): part is Extract<MessagePart, { type: 'tool-call' }> =>
							part.type === 'tool-call' && part.toolCallId === event.toolCallId,
					)
					if (target) {
						target.state = 'complete'
						target.output = event.output
					}
					log([
						{
							type: 'tool.result',
							toolCallId: event.toolCallId,
							state: 'complete',
							output: event.output,
						},
					])
					flushNow()
					break
				}
				case 'tool-error': {
					const message = event.error instanceof Error ? event.error.message : String(event.error)
					const target = parts.find(
						(part): part is Extract<MessagePart, { type: 'tool-call' }> =>
							part.type === 'tool-call' && part.toolCallId === event.toolCallId,
					)
					if (target) {
						target.state = 'error'
						target.error = message
					}
					log([{ type: 'tool.result', toolCallId: event.toolCallId, state: 'error', error: message }])
					flushNow()
					break
				}
				case 'finish-step': {
					steps += 1
					// One line per model call, carrying that call's own usage: the prompt it was
					// given and what it wrote. Reading one line as "the request" needs it not to be
					// a running total, which is what `turn.finished` reports instead.
					const stepUsage: Usage = {
						inputTokens: event.usage.inputTokens ?? 0,
						outputTokens: event.usage.outputTokens ?? 0,
						reasoningTokens: event.usage.outputTokenDetails?.reasoningTokens ?? 0,
						cachedInputTokens: event.usage.inputTokenDetails?.cacheReadTokens ?? 0,
						exact: event.usage.inputTokens !== undefined || event.usage.outputTokens !== undefined,
					}
					usage = {
						inputTokens: (usage.inputTokens ?? 0) + stepUsage.inputTokens,
						outputTokens: (usage.outputTokens ?? 0) + stepUsage.outputTokens,
						reasoningTokens: (usage.reasoningTokens ?? 0) + (stepUsage.reasoningTokens ?? 0),
						cachedInputTokens: (usage.cachedInputTokens ?? 0) + (stepUsage.cachedInputTokens ?? 0),
						exact: stepUsage.exact,
					}
					runOutputTokens += stepUsage.outputTokens
					log([{ type: 'step.finished', turnId, step: steps, usage: stepUsage }])
					break
				}
				case 'error': {
					const error = toAppError(event.error)
					parts.push({ type: 'error', kind: error.kind, message: error.message, retryable: error.retryable })
					logParts()
					flushNow()
					break
				}
				default:
					break
			}
		}

		const finishedAt = now()
		if (flushTimer) {
			clearTimeout(flushTimer)
			flushTimer = null
		}
		const totalUsage = await Promise.resolve(result.totalUsage).catch(() => undefined)
		if (totalUsage) {
			const input = totalUsage.inputTokens
			const output = totalUsage.outputTokens
			if (typeof input === 'number' || typeof output === 'number') {
				// The provider's own total beats the sum of the steps, so it replaces it. A continued
				// answer adds this run to the usage the answer already had, and its token rate stays
				// about the part that just streamed.
				const seedInput = options.resume ? (assistantMessage.usage?.inputTokens ?? 0) : 0
				const seedOutput = options.resume ? (assistantMessage.usage?.outputTokens ?? 0) : 0
				usage = {
					inputTokens: seedInput + (input ?? 0),
					outputTokens: seedOutput + (output ?? 0),
					reasoningTokens: totalUsage.outputTokenDetails?.reasoningTokens ?? usage.reasoningTokens,
					cachedInputTokens: totalUsage.inputTokenDetails?.cacheReadTokens ?? usage.cachedInputTokens,
					exact: true,
				}
				if (typeof output === 'number') runOutputTokens = output
			}
		}

		const aborted = controller.signal.aborted
		const duration = finishedAt - startedAt

		// The last part ends with the run, so it is a line whether or not it reached its end.
		logParts(aborted)
		const work = workOf(assistantMessage, duration, steps, options.resume)
		log([
			{
				type: 'turn.finished',
				messageId: assistantId,
				status: aborted ? 'aborted' : 'complete',
				model: selection.ref,
				usage,
				steps: work.steps ?? 0,
				durationMs: work.durationMs ?? duration,
			},
		])

		working = patchMessage(working, assistantId, (message) => ({
			...message,
			status: aborted ? 'aborted' : 'complete',
			usage,
			parts: [...parts],
			model: selection.ref,
			...work,
		}))
		working = withTitle(working)
		commitRun(working)

		runStore.set({
			status: 'idle',
			startedAt,
			firstTokenAt: firstTokenAt ?? finishedAt,
			finishedAt,
			outputTokens: runOutputTokens,
			tokensPerSecond: duration > 0 ? Math.round((runOutputTokens / duration) * 1000) : undefined,
			steps,
		})

		// "tool-calls" means the model asked for more tools and a bound stopped it there.
		// Ending the run silently is what makes a truncated answer look like a hang, so the
		// user is asked whether to spend another budget.
		const finishReason = await Promise.resolve(result.finishReason).catch(() => undefined)
		if (!aborted && finishReason === 'tool-calls') {
			if (parts.length > seeded) {
				// Name the bound that actually ran out. When the clock fired it is reported even if
				// the step count was reached in the same step, because "ran for 1 min" is the fact
				// that explains this particular stop.
				runLimitStore.set(
					timeLimitHit ? { kind: 'time', seconds: maxRunSeconds } : { kind: 'steps', limit: maxToolSteps },
				)
			} else {
				// A continuation that added nothing would re-offer the same banner for ever,
				// which reads as a button that does not work. Say what happened instead.
				runStore.set({
					status: 'idle',
					error: {
						kind: 'unsupported',
						message:
							'The model asked for tools again but returned nothing to run. Ask again, or raise the limit.',
						// Retrying would regenerate the whole answer and repeat every tool call,
						// so the message alone is the honest offer.
						retryable: false,
					},
				})
			}
		}

		if (isCurrentConversation()) {
			publishContext(working, settings, selection)
			const performed = await maybeAutoCompact(working, settings, selection, commitRun)
			if (performed) refreshContext()
		}
	} catch (error) {
		const appError = toAppError(error)

		if (appError.kind === 'context-overflow' && !options.retried) {
			try {
				const selection = resolveSelection(settings, working)
				working = await summarize(working, settings, selection)
				// The answer starts again from nothing: the log says so, so the fold can drop what
				// was streamed rather than leaving half a sentence in front of the retry.
				log([{ type: 'message.reset', messageId: assistantId }])
				working = patchMessage(working, assistantId, (message) => ({
					...message,
					parts: [],
					status: 'streaming',
					steps: undefined,
					durationMs: undefined,
				}))
				commitRun(working)
				activeController = null
				delegated = true
				await runTurn(assistantId, { retried: true })
				return
			} catch {
				// Fall through and report the original error.
			}
		}

		const stoppedWork = workOf(assistantMessage, now() - startedAt, steps, options.resume)
		if (appError.kind === 'aborted') {
			logParts(true)
			log([
				{
					type: 'turn.finished',
					messageId: assistantId,
					status: 'aborted',
					steps: stoppedWork.steps ?? 0,
					durationMs: stoppedWork.durationMs ?? 0,
				},
			])
			working = patchMessage(working, assistantId, (message) => ({
				...message,
				status: 'aborted',
				...stoppedWork,
			}))
		} else {
			const errorPart = {
				type: 'error' as const,
				kind: appError.kind,
				message: appError.message,
				retryable: appError.retryable,
			}
			logParts(true)
			// A stream error already appended its own part; repeating it would show twice.
			const alreadyReported = parts[parts.length - 1]?.type === 'error'
			log([
				...(alreadyReported
					? []
					: [
							{
								type: 'part.appended' as const,
								messageId: assistantId,
								index: parts.length,
								part: errorPart,
							},
						]),
				{
					type: 'turn.finished',
					messageId: assistantId,
					status: 'error',
					steps: stoppedWork.steps ?? 0,
					durationMs: stoppedWork.durationMs ?? 0,
				},
			])
			working = patchMessage(working, assistantId, (message) => ({
				...message,
				status: 'error',
				...stoppedWork,
				parts: alreadyReported ? message.parts : [...message.parts, errorPart],
			}))
		}
		commitRun(working)
		runStore.set({
			status: 'idle',
			error:
				appError.kind === 'aborted'
					? undefined
					: { kind: appError.kind, message: appError.message, retryable: appError.retryable },
		})
		if (isCurrentConversation()) publishContext(working)
	} finally {
		if (activeController === controller) activeController = null
		if (!delegated && runStore.get().status === 'streaming') runStore.set({ status: 'idle' })
		// Session ids die with a turn; the next turn reconnects and re-lists tools.
		await mcpBundle?.close()
		// A retried run owns the run state and drains itself; a run for a conversation
		// that is no longer on screen leaves its queue for when that chat is reopened.
		if (!delegated && isCurrentConversation() && !queuePausedStore.get()) void drainQueue()
	}
}

function withTitle(conversation: Conversation): Conversation {
	if (conversation.title !== 'New chat') return conversation
	const firstUser = conversation.messages.find((message) => message.role === 'user')
	const text = firstUser ? messageText(firstUser) : ''
	if (!text) return conversation
	const title = text.replace(/\s+/g, ' ').slice(0, 64)
	persistChatEvents(conversation, [{ type: 'chat.retitled', title }])
	return { ...conversation, title }
}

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

/** Bind the pages that are waiting to the turn that is about to start. */
async function claimPendingPages(messageId: string): Promise<PageSnapshot[]> {
	const waiting = pendingPages()
	if (waiting.length === 0) return []
	const claimed = waiting.map((page) => ({ ...page, messageId }))
	await Promise.all(claimed.map(savePage))
	const byId = new Map(claimed.map((page) => [page.id, page]))
	bindPages(pagesStore.get().map((page) => byId.get(page.id) ?? page))
	return claimed
}

/**
 * What the composer held when the user pressed Submit, frozen with the prompt.
 *
 * The agent and the skills are read here rather than live for the same reason the tab is: a
 * prompt may wait minutes in the queue, and both decide the prompt and the tools the turn is
 * sent with. `undefined` means "leave the chat as it is", which is what a restored chat and a
 * regenerate want.
 */
export interface TurnSelection {
	promptTemplateId?: string
	tab?: PromptTab
	agent?: string | null
	skills?: string[]
}

/** Append a user turn plus its empty assistant answer and run it. Assumes idle. */
async function startTurn(content: string, selection: TurnSelection = {}): Promise<void> {
	const conversation = conversationStore.get()
	const { promptTemplateId, tab } = selection
	// A chat that has never chosen answers with the default agent, and that id is what gets
	// stored: one representation of one answer, so `null` never has to mean two things.
	const agent = resolveAgentId(
		agentsStore.get(),
		selection.agent !== undefined ? selection.agent : conversation.agent,
	)
	const skills = selection.skills ?? conversation.skills ?? defaultEnabledSkills()

	// A change of agent or of skills is a new fact about the chat, so it is a log line rather
	// than an edit — exactly as `chat.model` is. Nothing is written when the choice matches what
	// the chat already had, which is what makes "changed my mind before sending" cost nothing.
	const selectionEvents: ChatEventBody[] = []
	if ((conversation.agent ?? null) !== agent) selectionEvents.push({ type: 'chat.agent', agent })
	if (!sameSkills(conversation.skills ?? defaultEnabledSkills(), skills)) {
		selectionEvents.push({ type: 'chat.skills', skills })
	}

	const userMessageId = createId('msg')
	// Pages added since the last turn join this one. The block is written into the prompt
	// here, once, and never rewritten — that is what keeps the earlier turns cacheable.
	const claimed = await claimPendingPages(userMessageId)
	const userMessage: ChatMessage = {
		id: userMessageId,
		role: 'user',
		parts: [
			...claimed.map((page): PageRefPart => ({ type: 'page-ref', pageId: page.id })),
			{ type: 'text', text: content },
		],
		createdAt: now(),
		status: 'complete',
		promptTemplateId,
		tab,
	}
	const assistantMessage: ChatMessage = {
		id: createId('msg'),
		role: 'assistant',
		parts: [],
		createdAt: now(),
		status: 'streaming',
	}
	const updated: Conversation = {
		...conversation,
		title: conversation.messages.length === 0 ? content.replace(/\s+/g, ' ').slice(0, 64) : conversation.title,
		agent,
		skills,
		messages: [...conversation.messages, userMessage, assistantMessage],
		updatedAt: now(),
	}
	commit(updated)
	// The selection facts are written before the request: a panel closed mid-answer must still
	// have the agent and the skills the answer belonged to.
	persistChatEvents(updated, [
		...selectionEvents,
		{
			type: 'turn.started',
			messageId: userMessage.id,
			text: content,
			createdAt: userMessage.createdAt,
			...(promptTemplateId ? { promptTemplateId } : {}),
			...(tab ? { tab } : {}),
			pages: claimed.map((page) => ({ pageId: page.id, handle: page.handle })),
		},
		{ type: 'message.started', messageId: assistantMessage.id, createdAt: assistantMessage.createdAt },
	])
	await runTurn(assistantMessage.id)
}

/** Same ids in the same order: the selection is a set, and its order is the catalogue's. */
function sameSkills(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((id, index) => id === b[index])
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
	// Typing and sending is an explicit intent to keep the loop moving.
	queuePausedStore.set(false)

	if (draining || runStore.get().status !== 'idle') {
		await enqueuePrompt(conversationStore.get().id, content, {
			promptTemplateId,
			tab,
			...(agent !== undefined ? { agent } : {}),
			...(skills !== undefined ? { skills } : {}),
		})
		// The run may have gone idle while the queue write was in flight, and its own
		// drain has already passed. Ask for another pass; a live drain ignores this.
		void drainQueue()
		return
	}

	await startTurn(content, { promptTemplateId, tab, agent, skills })
}

/**
 * Start queued prompts one after another. Each prompt leaves the queue before its turn
 * begins, so a failing answer cannot replay the same entry forever.
 */
async function drainQueue(): Promise<void> {
	if (draining || switchingConversation || queuePausedStore.get()) return
	draining = true
	const conversationId = conversationStore.get().id
	try {
		while (
			!switchingConversation &&
			!queuePausedStore.get() &&
			conversationStore.get().id === conversationId &&
			runStore.get().status === 'idle'
		) {
			const next = await takeNextQueuedPrompt(conversationId)
			if (!next) break
			// The panel may have moved on while the write was in flight; the prompt still
			// belongs to its own conversation, so hand it back instead of starting it here.
			if (
				switchingConversation ||
				conversationStore.get().id !== conversationId ||
				runStore.get().status !== 'idle'
			) {
				await restorePromptFront(conversationId, next)
				break
			}
			await startTurn(next.text, {
				promptTemplateId: next.promptTemplateId,
				tab: next.tab,
				...(next.agent !== undefined ? { agent: next.agent } : {}),
				...(next.skills !== undefined ? { skills: next.skills } : {}),
			})
		}
	} finally {
		draining = false
	}
}

/** Remove the last assistant answer and generate it again from the same user turn. */
export async function regenerate(): Promise<void> {
	if (draining || runStore.get().status !== 'idle') return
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
	await runTurn(assistantMessage.id)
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
	runLimitStore.set(null)
	if (draining || runStore.get().status !== 'idle') {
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
	await runTurn(last.id, { resume: true })
}

/** Leave the answer as it stopped: the bound stands, and the banner goes away. */
export function cancelRunLimit(): void {
	runLimitStore.set(null)
}

/* ----------------------------------------------------------------- compaction */

async function summarize(
	conversation: Conversation,
	settings = settingsStore.get(),
	selection = resolveSelection(settings, conversation),
): Promise<Conversation> {
	const plan = planCompaction(conversation.messages, settings.context.keepRecentTurns)
	// Nothing to summarize yet. The cheap pass that used to shrink old reasoning and tool output
	// is now applied to the request rather than to the stored messages, so history keeps what
	// actually happened and the prompt still stays small.
	if (!plan) return conversation

	try {
		const model = await createLanguageModel(selection.provider, selection.ref.modelId)
		const prompt = buildSummaryPrompt(plan.toSummarize, conversation.summary?.text)
		// A summary wants the most likely wording, not a lively one.
		const { text } = await generateText({ model, prompt, temperature: 0.2, maxOutputTokens: 900 })
		const summary: ConversationSummary = {
			text: text.trim(),
			throughMessageId: plan.throughMessageId,
			createdAt: now(),
			tokenEstimate: estimateTokens(text),
		}
		persistChatEvents(conversation, [{ type: 'chat.summarized', summary }])
		return { ...conversation, summary, updatedAt: now() }
	} catch {
		// Summarization must never make things worse: the chat stays exactly as it was.
		return conversation
	}
}

async function maybeAutoCompact(
	conversation: Conversation,
	settings: AppSettings,
	selection: Selection,
	persist: (conversation: Conversation) => void = commit,
): Promise<boolean> {
	const snapshot = contextStore.get()
	if (snapshot.usedTokens < snapshot.compactionAt) return false
	const compacted = await summarize(conversation, settings, selection)
	if (compacted === conversation) return false
	persist(compacted)
	return true
}

/** Compact on demand from the context panel. */
export async function compactNow(): Promise<void> {
	if (draining || runStore.get().status !== 'idle') return
	const settings = settingsStore.get()
	const conversation = conversationStore.get()
	runStore.set({ status: 'compacting' })
	try {
		const selection = resolveSelection(settings, conversation)
		// Compaction is a model call of its own, so it needs the same gate a turn does.
		await ensureProviderReachable(selection.provider)
		const compacted = await summarize(conversation, settings, selection)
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
	void drainQueue()
}

/* ------------------------------------------------------------------ helpers */

/** Dismiss the error banner without starting a new run. */
export function clearRunError(): void {
	const state = runStore.get()
	if (!state.error) return
	runStore.set({ ...state, error: undefined })
}
