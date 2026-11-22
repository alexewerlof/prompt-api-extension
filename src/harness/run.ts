/**
 * One run, from the prompt to the last line of its log.
 *
 * This is the loop that used to live in `src/state/chat.ts`. It is here because a run is
 * not a panel: it is an execution of the agent, and the document that happens to host it
 * is a deployment detail (`ARCHITECTURE.md` §5). Everything it needs from the outside
 * arrives through a `RunPort`, so the same code can run inside the side panel today and
 * inside the offscreen harness tomorrow.
 *
 * What stays here, deliberately:
 *
 * - **The throttle.** Text deltas arrive dozens of times a second; committing each one
 *   would re-render the whole markdown tree per token. The reducer (`stream.ts`) owns what
 *   an answer becomes; this file owns when a frame is drawn, because that is the only
 *   thing that depends on there being a screen at all.
 * - **The clock and the bounds.** They are checked between steps, and a bound that fired
 *   is a question rather than an ending (`createRunLimits`).
 * - **The order of the log.** A turn's user line, its answer's parts and its tool calls are
 *   appended in the order they happened, because the fold has no other way to rebuild it.
 */

import { generateText, streamText } from 'ai'
import type { ToolSet } from 'ai'
import type {
	AppSettings,
	ChatMessage,
	Conversation,
	ConversationSummary,
	MessagePart,
	ModelRef,
	PageSnapshot,
} from '../core/types'
import { createId, now } from '../core/util'
import { hasEnabledTools, normalizeSettings, thinkingForModel } from '../core/settings'
import { agentSteps, effectiveBuiltInTools, resolveAgent, resolveAgentId } from '../core/agents'
import { selectSkills } from '../core/skills'
import { messageText } from '../core/context/assembly'
import { buildSummaryPrompt, planCompaction } from '../core/context/compaction'
import { estimateTokens } from '../core/context/tokens'
import { createRunClock, type RunLimit } from '../core/run-limit'
import type { RunPause } from '../core/run-pause'
import { normalizeThinking } from '../providers/catalog'
import { toAppError } from '../providers/errors'
import { buildProviderOptions, createLanguageModel } from '../providers/registry'
import { ensureProviderReachable } from '../providers/probe'
import type { ToolContext } from '../browser/tools'
import type { ChatEventBody } from '../core/log/events'
import {
	applyStreamEvent,
	createStreamState,
	logFinishedParts,
	mergeTotalUsage,
	withStreamedParts,
	type StreamHooks,
} from './stream'
import { createRunLimits } from './limits'
import type { ModelSelection, RunMark, RunPort, TurnSelection } from './ports'
import { loadSystemPrompt, publishContext, refreshContext, resolveSelection, sameModel } from './request'

/* ------------------------------------------------------------- module state */

let activeController: AbortController | null = null
/** True while `drainQueue` owns the run loop, so a nested turn does not drain twice. */
let draining = false
/** True while the document is swapping conversations; no run may start in that window. */
let switchingConversation = false

/**
 * Why a run was stopped from outside.
 *
 * `user` is the Stop button: the answer ends where it is and the queue parks. `handover` is another
 * window taking the chat — the run has to stop, because the log now has one writer and it is not
 * this document, but the user never asked for the answer to end. So it is recorded as
 * **interrupted** rather than aborted, which is what makes Continue a legitimate offer in the
 * window that took over (`core/run-pause.ts`).
 */
export type StopReason = 'user' | 'handover'

/** Abort the run in flight, if there is one. */
export function stopRun(reason: StopReason = 'user'): void {
	activeController?.abort(reason)
}

/** Whether the loop is currently draining its queue. */
export function isDraining(): boolean {
	return draining
}

/** Tell the loop a conversation swap is in flight, so it starts nothing. */
export function setSwitchingConversation(flag: boolean): void {
	switchingConversation = flag
}

/* ----------------------------------------------------------------- helpers */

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
 * A continued answer adds a run to the one that hit the tool-bound, so its numbers are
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

/** Give the chat a title from its first prompt, once. */
function withTitle(port: RunPort, conversation: Conversation): Conversation {
	if (conversation.title !== 'New chat') return conversation
	const firstUser = conversation.messages.find((message) => message.role === 'user')
	const text = firstUser ? messageText(firstUser) : ''
	if (!text) return conversation
	const title = text.replace(/\s+/g, ' ').slice(0, 64)
	port.log(conversation, [{ type: 'chat.retitled', title }])
	return { ...conversation, title }
}

/**
 * Record a failed model call, without turning it into an extension defect.
 *
 * Two things are easy to get wrong here, and both have been:
 *
 * - **The SDK must be given an `onError`**, because `streamText` defaults to `console.error(error)`
 *   and would otherwise log a raw `TypeError: Failed to fetch` next to the error part the user is
 *   already reading.
 * - **Nothing above `debug` may be logged for this.** `chrome://extensions` → Errors collects
 *   console **warnings as well as errors**, so a `console.warn` here is listed as a failure of the
 *   extension — a screenshot of that page is how this was reported. And a local provider being
 *   down is not a fault at all: a llama.cpp server is started and stopped by hand, so
 *   "unreachable" is an ordinary state of the world (`slm-harness`).
 *
 * The report is the error part in the transcript, which names the endpoint and offers Retry.
 * This line exists only for someone who turned on verbose logging in DevTools.
 */
function reportProviderFailure(error: unknown): void {
	const appError = toAppError(error)
	// A run the user stopped ended the way they asked it to, and asks for no report at all.
	if (appError.kind === 'aborted') return
	console.debug('[lbai] provider call failed:', appError.kind, appError.message)
}

/**
 * How a run that was stopped from outside ends, or `null` when it was not stopped.
 *
 * Two exits reach this: the stream throws (`catch`) and the stream simply ends (`try`), and which
 * one happens depends on how far the abort got. They must agree, or the same hand-over records
 * `interrupted` on a slow step and `aborted` on a fast one — a difference nobody could reproduce
 * and everybody would report as "it halts sometimes".
 *
 * `aborted` is a Stop: final, and `continueRun` refuses it. `interrupted` is a hand-over: the answer
 * may be picked up in the window that took the chat (`core/run-pause.ts`).
 */
function stopStatus(signal: AbortSignal): 'interrupted' | 'aborted' | null {
	if (!signal.aborted) return null
	return signal.reason === 'handover' ? 'interrupted' : 'aborted'
}

/** Same ids in the same order: the selection is a set, and its order is the catalogue's. */
function sameSkills(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((id, index) => id === b[index])
}

/** Bind the pages that are waiting to the turn that is about to start. */
async function claimPendingPages(port: RunPort, messageId: string): Promise<PageSnapshot[]> {
	const waiting = port.pendingPages()
	if (waiting.length === 0) return []
	const claimed = waiting.map((page) => ({ ...page, messageId }))
	await Promise.all(claimed.map((page) => port.savePage(page)))
	const byId = new Map(claimed.map((page) => [page.id, page]))
	port.bindPages(port.pages().map((page) => byId.get(page.id) ?? page))
	return claimed
}

/* ------------------------------------------------------------------- prompts */

/** Append a user turn plus its empty assistant answer and run it. Assumes idle. */
export async function startTurn(port: RunPort, content: string, selection: TurnSelection = {}): Promise<void> {
	// A turn nobody owns is a turn two documents would answer. The panel's composer is gone on the
	// lock screen, so this is the backstop for the paths that do not go through it — a restored
	// queue draining, an action fired from an event — rather than the usual way in.
	if (!port.canWrite()) return
	const conversation = port.conversation()
	const { promptTemplateId, tab } = selection
	// A chat that has never chosen answers with the default agent, and that id is what gets
	// stored: one representation of one answer, so `null` never has to mean two things.
	const agent = resolveAgentId(port.agents(), selection.agent !== undefined ? selection.agent : conversation.agent)
	const skills = selection.skills ?? conversation.skills ?? port.defaultSkills()

	// A change of agent or of skills is a new fact about the chat, so it is a log line rather
	// than an edit — exactly as `chat.model` is. Nothing is written when the choice matches what
	// the chat already had, which is what makes "changed my mind before sending" cost nothing.
	const selectionEvents: ChatEventBody[] = []
	if ((conversation.agent ?? null) !== agent) selectionEvents.push({ type: 'chat.agent', agent })
	if (!sameSkills(conversation.skills ?? port.defaultSkills(), skills)) {
		selectionEvents.push({ type: 'chat.skills', skills })
	}

	const userMessageId = createId('msg')
	// Pages added since the last turn join this one. The block is written into the prompt
	// here, once, and never rewritten — that is what keeps the earlier turns cacheable.
	const claimed = await claimPendingPages(port, userMessageId)
	const userMessage: ChatMessage = {
		id: userMessageId,
		role: 'user',
		parts: [
			...claimed.map((page): MessagePart => ({ type: 'page-ref', pageId: page.id })),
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
	port.commit(updated)
	// The selection facts are written before the request: a panel closed mid-answer must still
	// have the agent and the skills the answer belonged to.
	port.log(updated, [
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
	await runTurn(port, assistantMessage.id)
}

/**
 * Start queued prompts one after another. Each prompt leaves the queue before its turn
 * begins, so a failing answer cannot replay the same entry forever.
 */
export async function drainQueue(port: RunPort): Promise<void> {
	if (draining || switchingConversation || port.queuePaused() || !port.canWrite()) return
	draining = true
	const conversationId = port.conversation().id
	try {
		while (
			!switchingConversation &&
			!port.queuePaused() &&
			port.conversation().id === conversationId &&
			port.run().status === 'idle'
		) {
			const next = await port.takeNextQueuedPrompt(conversationId)
			if (!next) break
			// The panel may have moved on while the write was in flight; the prompt still
			// belongs to its own conversation, so hand it back instead of starting it here.
			if (switchingConversation || port.conversation().id !== conversationId || port.run().status !== 'idle') {
				await port.restorePromptFront(conversationId, next)
				break
			}
			await startTurn(port, next.text, {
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

/* ----------------------------------------------------------------- compaction */

export async function summarize(
	port: RunPort,
	conversation: Conversation,
	settings = port.settings(),
	selection: ModelSelection = resolveSelection(settings, conversation),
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
		port.log(conversation, [{ type: 'chat.summarized', summary }])
		return { ...conversation, summary, updatedAt: now() }
	} catch {
		// Summarization must never make things worse: the chat stays exactly as it was.
		return conversation
	}
}

export async function maybeAutoCompact(
	port: RunPort,
	conversation: Conversation,
	settings: AppSettings,
	selection: ModelSelection,
	persist: (conversation: Conversation) => void,
): Promise<boolean> {
	const snapshot = port.context()
	if (snapshot.usedTokens < snapshot.compactionAt) return false
	const compacted = await summarize(port, conversation, settings, selection)
	if (compacted === conversation) return false
	persist(compacted)
	return true
}

/* --------------------------------------------------------------- the model run */

export interface RunOptions {
	/** True when retrying after a context overflow, so we do not loop forever. */
	retried?: boolean
	/**
	 * True when continuing an answer that hit the tool-step cap: keep its parts and add to
	 * the same message instead of starting a second bubble.
	 */
	resume?: boolean
}

/**
 * Run one answer: compose the request, stream it, and record what happened.
 *
 * The run is bounded by steps and by time, and either bound stops the loop while the model
 * still wants tools. That is a **question**, not an ending — `runLimitStore` is set and the
 * panel offers Continue, which runs the same message again with `resume: true` so both
 * bounds restart and the tool calls already made are replayed rather than repeated.
 */
export async function runTurn(port: RunPort, assistantId: string, options: RunOptions = {}): Promise<void> {
	// Read once, before the first request of the run: the prompt prefix must not change between
	// two steps of one answer.
	await loadSystemPrompt(port)
	const settings: AppSettings = normalizeSettings(port.settings())
	const controller = new AbortController()
	activeController = controller
	const startedAt = now()
	/**
	 * The time bound's clock, started at the first output token rather than at `startedAt`.
	 *
	 * Everything before that token is the server's time — loading a model, processing the prompt,
	 * finishing a download — and stopping a run for it would penalise an agent that had not yet
	 * done anything. Approval waits are excluded too (see the `requestApproval` override below).
	 */
	const runClock = createRunClock()

	port.setRun({ status: 'streaming', messageId: assistantId, startedAt })
	// A new run answers the old offer: neither banner must survive into this one.
	port.setRunLimit(null)
	port.setInterrupted(null)

	let working = port.conversation()
	const assistantMessage = working.messages.find((message) => message.id === assistantId)
	if (!assistantMessage) {
		port.setRun({ status: 'idle' })
		return
	}
	// The user can open another conversation from history while this one streams. Once
	// that happens the run must not push its own transcript back into the panel: it
	// persists to the database instead, so the partial answer is still there later.
	const runConversationId = working.id
	const isCurrentConversation = () => port.isCurrentConversation(runConversationId)
	/**
	 * The tenure this run belongs to.
	 *
	 * Captured before the first request and re-checked at every step boundary. A run that lost the
	 * chat — another window took it, or this one opened another — must not keep costing model calls
	 * or writing lines into a log it no longer owns.
	 */
	const runEpoch = port.beginWrite(runConversationId)
	if (runEpoch === null) {
		port.setRun({ status: 'idle' })
		return
	}
	/**
	 * The one run fact a reload has to keep.
	 *
	 * `running` is not a promise to the panel that the model is still working — the host that
	 * wrote it is the only one that could know that. It is what the *next* reader reads: a
	 * `running` row found by a panel that did not write it means the run's host is gone, so the
	 * answer is interrupted and the panel clears the row. A `limit` row outlives everything,
	 * because it is a question the user has not answered yet.
	 */
	const recordRun = (mark: RunMark) => {
		void port.writeRun(runConversationId, mark)
	}
	const forgetRun = () => {
		void port.clearRun(runConversationId)
	}
	/**
	 * A question the run is waiting on, written before it waits and taken back after.
	 *
	 * An approval always waits on the user, so the row says `paused` for exactly as long as the
	 * dialog is on screen. A site grant is reported by the document that raises the box
	 * (`noteSiteAccessPause`), because only it knows whether Chrome had to be asked at all.
	 */
	const recordPause = (pause: RunPause) => recordRun({ status: 'paused', messageId: assistantId, pause })
	const recordRunning = () => recordRun({ status: 'running', messageId: assistantId })
	// From here until the turn ends, this chat has a run in flight; a reload that finds this row
	// knows the answer it names was interrupted rather than finished.
	recordRun({ status: 'running', messageId: assistantId })
	/**
	 * The panel shows a run for its own chat; a run for a chat the user has left only writes.
	 * The log is appended either way — that is why leaving the chat mid-answer cannot lose it.
	 */
	const commitRun = (conversation: Conversation) => {
		if (isCurrentConversation()) port.commit(conversation)
	}
	/** Append lines to this chat's log, in the order the run produced them. */
	const log = (bodies: readonly ChatEventBody[]) => port.log(working, bodies)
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
	let mcpBundle: Awaited<ReturnType<RunPort['buildMcpTools']>> | null = null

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
	 * The stream's own bookkeeping — which part is next to log, what the steps and usage add up to —
	 * in the reducer that owns it (`src/harness/stream.ts`). This loop keeps only the things a
	 * reducer cannot know: the throttle, the clock, and how a line reaches this chat's log.
	 */
	const stream = createStreamState(parts, {
		startedAt,
		messageId: assistantId,
		turnId,
		...(assistantMessage.usage ? { usage: assistantMessage.usage } : {}),
		continued: options.resume ?? false,
	})
	const logParts = (partial = false) => logFinishedParts(stream, streamHooks(), partial)
	/** The model this run records, set once the selection resolves. */
	let streamModel: ModelRef | null = null
	// Text deltas can arrive dozens of times per second. Committing each one would re-render the
	// whole markdown tree per token, so coalesce them; tool and status events commit immediately
	// because they change the message structure.
	let flushTimer: ReturnType<typeof setTimeout> | null = null
	let lastFlush = 0
	const COMMIT_INTERVAL_MS = 50

	const updateParts = () => {
		working = patchMessage(working, assistantId, (message) => withStreamedParts(message, stream, streamModel))
		commitRun(working)
	}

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

	/**
	 * What the reducer is allowed to do without knowing what a panel is.
	 *
	 * The throttle lives here, not in the reducer: text deltas arrive dozens of times a second and
	 * committing each one would re-render the whole markdown tree per token, while a tool call or a
	 * status change has to commit at once because it changes the message's structure.
	 */
	function streamHooks(): StreamHooks {
		return {
			commit: (immediate) => (immediate ? flushNow() : flushSoon()),
			log,
			firstToken: (at) => runClock.start(at),
			toolInfo: (toolName) => mcpBundle?.info.get(toolName),
		}
	}

	/**
	 * The offer this run leaves behind when a bound stopped it while it still wanted tools.
	 *
	 * Declared outside the `try` because `finally` has to know: a run that was stopped by the
	 * user with prompts queued must not overwrite a bound's question with a queue pause.
	 */
	let offered: RunLimit | null = null

	try {
		const selection = resolveSelection(settings, working)
		streamModel = selection.ref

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

		let context = publishContext(port, working, settings, selection)

		// Pre-flight compaction: summarize before spending a request that would overflow.
		if (context.totalTokens > context.budget.compactionAt) {
			const compacted = await summarize(port, working, settings, selection)
			working = compacted
			commitRun(working)
			context = publishContext(port, working, settings, selection)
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
			getPages: () => port.pages(),
			getConversationId: () => runConversationId,
			findPageByUrl: (url) => port.findPageByUrl(url),
			remember: (text) => port.remember(text),
			// An approval is the run waiting on the user, not the model working, so the time bound
			// stops counting while the question is on screen. Without this a slow answer would spend
			// the answer's whole budget on a dialog the model never asked for.
			requestApproval: async (toolCallId, toolName, input, signal) => {
				runClock.pause(now())
				// The row says `paused` while the dialog is up, so a reload can say what was being
				// asked rather than merely that the answer stopped.
				recordPause({ kind: 'approval', toolCallId, toolName })
				try {
					return await port.requestApproval(toolCallId, toolName, input, signal)
				} finally {
					runClock.resume(now())
					recordRunning()
				}
			},
			// A tab a tool opened is the extension's doing, not the user's: recording it on the
			// card and grouping it under this chat is what keeps the two apart.
			onToolTab: (toolCallId, tabId) => port.onToolTab(runConversationId, toolCallId, tabId),
			attachTab: (tabId, signal, source) => port.attachTab(tabId, signal, source),
			runShell: (command) => port.runShell(command),
		}
		const agent = resolveAgent(port.agents(), working.agent)
		const narrowedTools = effectiveBuiltInTools(settings, agent)
		// Same rule as `publishContext`: no shell, no skills — the block would name files the
		// request cannot open.
		const skills = port.hasPageTools(narrowedTools)
			? selectSkills(port.skills(), working.skills ?? port.defaultSkills())
			: []
		const builtInTools = port.buildTools(runTools, narrowedTools)

		// MCP servers connect per turn: a server edited in Settings must never keep
		// serving yesterday's tools. Failures become warnings, never exceptions.
		port.setMcpWarnings([])
		mcpBundle = await port.buildMcpTools(runTools, settings.tools.mcp, controller.signal)
		port.setMcpWarnings(mcpBundle?.warnings ?? [])

		const tools: ToolSet = { ...builtInTools, ...(mcpBundle?.tools ?? {}) }
		if (Object.keys(tools).length === 0 && toolsEnabled) {
			// Nothing could be loaded, so the page index in the prompt cannot be acted on.
			context = publishContext(port, working, settings, selection, false)
		}

		// The two bounds on this run. Both are checked between steps, and a bound that is switched off
		// contributes no condition at all — which is the state Settings warns about.
		const maxToolSteps = agentSteps(agent, settings.context.maxToolSteps)
		const maxRunSeconds = settings.context.maxRunSeconds
		const limits = createRunLimits({
			maxToolSteps,
			maxRunSeconds,
			stepLimitEnabled: settings.context.stepLimitEnabled,
			timeLimitEnabled: settings.context.timeLimitEnabled,
			clock: runClock,
		})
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
			stopWhen: [
				...limits.stopConditions,
				// **The fence, between steps.** A chat that changed hands stops this run at the next
				// step boundary; it is aborted with `handover`, so the status, the queue and the log
				// all take the same path as a take-over the window heard about over the channel.
				async () => {
					if (await port.holdsWrite(runConversationId, runEpoch)) return false
					controller.abort('handover')
					return true
				},
			],
			// No temperature: the server's own default is the only one in play, so the request
			// leaves the field out. The output cap is the provider's override, if it has one.
			maxOutputTokens: selection.provider.maxOutputTokensOverride,
			providerOptions: buildProviderOptions(selection.provider, selection.ref.modelId, thinking, selection.info),
			abortSignal: controller.signal,
			// Without this the SDK logs the raw failure with `console.error`, which Chrome's
			// extension error page attributes to the panel (see `reportProviderFailure`).
			onError: ({ error }) => reportProviderFailure(error),
		})

		for await (const event of result.fullStream) {
			if (controller.signal.aborted) break
			applyStreamEvent(stream, event as { type: string } & Record<string, unknown>, streamHooks())
		}

		const finishedAt = now()
		if (flushTimer) {
			clearTimeout(flushTimer)
			flushTimer = null
		}
		const totalUsage = await Promise.resolve(result.totalUsage).catch(() => undefined)
		// The provider's own figures replace the sum of the steps; a continued answer adds this run
		// to what the answer already had, and only this run's output counts toward the token rate.
		mergeTotalUsage(stream, totalUsage, {
			...(assistantMessage.usage ? { seed: assistantMessage.usage } : {}),
			continued: options.resume ?? false,
		})

		// A stopped run reaches here when the stream *ended* rather than throwing, which is half
		// the time. Both exits have to agree on what the stop meant, or one hand-over records
		// `interrupted` and the next records `aborted` (`stopStatus`).
		const stopped = stopStatus(controller.signal)
		const aborted = stopped !== null
		const duration = finishedAt - startedAt

		// The last part ends with the run, so it is a line whether or not it reached its end.
		logParts(aborted)
		const work = workOf(assistantMessage, duration, stream.steps, options.resume)
		log([
			{
				type: 'turn.finished',
				messageId: assistantId,
				status: stopped ?? 'complete',
				model: selection.ref,
				usage: stream.usage,
				steps: work.steps ?? 0,
				durationMs: work.durationMs ?? duration,
			},
		])

		working = patchMessage(working, assistantId, (message) => ({
			...message,
			status: stopped ?? 'complete',
			usage: stream.usage,
			parts: [...stream.parts],
			model: selection.ref,
			...work,
		}))
		working = withTitle(port, working)
		commitRun(working)

		port.setRun({
			status: 'idle',
			messageId: assistantId,
			startedAt,
			firstTokenAt: stream.firstTokenAt ?? finishedAt,
			finishedAt,
			outputTokens: stream.outputTokens,
			tokensPerSecond: duration > 0 ? Math.round((stream.outputTokens / duration) * 1000) : undefined,
			steps: stream.steps,
		})

		// "tool-calls" means the model asked for more tools and a bound stopped it there.
		// Ending the run silently is what makes a truncated answer look like a hang, so the
		// user is asked whether to spend another budget.
		const finishReason = await Promise.resolve(result.finishReason).catch(() => undefined)
		if (!aborted && finishReason === 'tool-calls') {
			if (stream.parts.length > seeded) {
				// Name the bound that actually ran out, which is what the sentence names.
				offered = limits.offer(true)
				if (offered) port.setRunLimit(offered)
			} else {
				// A continuation that added nothing would re-offer the same banner for ever,
				// which reads as a button that does not work. Say what happened instead.
				port.setRun({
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

		if (offered)
			recordRun({ status: 'paused', messageId: assistantId, pause: { kind: 'run-limit', limit: offered } })
		else forgetRun()

		if (isCurrentConversation()) {
			publishContext(port, working, settings, selection)
			// A stopped run — a Stop or a hand-over — does not compact: compaction is a model call of
			// its own, and it appends `chat.summarized` to a log this window may no longer own. The
			// next run in the window that does own the chat compacts if it needs to.
			if (!aborted) {
				const performed = await maybeAutoCompact(port, working, settings, selection, commitRun)
				if (performed) refreshContext(port)
			}
		}
	} catch (error) {
		const appError = toAppError(error)

		if (appError.kind === 'context-overflow' && !options.retried) {
			try {
				const selection = resolveSelection(settings, working)
				working = await summarize(port, working, settings, selection)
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
				await runTurn(port, assistantId, { retried: true })
				return
			} catch {
				// Fall through and report the original error.
			}
		}

		const stoppedWork = workOf(assistantMessage, now() - startedAt, stream.steps, options.resume)
		if (appError.kind === 'aborted') {
			// A handover stopped this run, but the user did not: the answer is interrupted, which is the
			// one stop Continue may pick up from. A user's Stop is final and says so.
			const status = stopStatus(controller.signal) ?? ('aborted' as const)
			logParts(true)
			log([
				{
					type: 'turn.finished',
					messageId: assistantId,
					status,
					steps: stoppedWork.steps ?? 0,
					durationMs: stoppedWork.durationMs ?? 0,
				},
			])
			working = patchMessage(working, assistantId, (message) => ({
				...message,
				status,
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
			const alreadyReported = stream.parts[stream.parts.length - 1]?.type === 'error'
			log([
				...(alreadyReported
					? []
					: [
							{
								type: 'part.appended' as const,
								messageId: assistantId,
								index: stream.parts.length,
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
		port.setRun({
			status: 'idle',
			messageId: assistantId,
			error:
				appError.kind === 'aborted'
					? undefined
					: { kind: appError.kind, message: appError.message, retryable: appError.retryable },
		})
		// A failed, stopped or overflowed run leaves no offer behind; the transcript is the report.
		forgetRun()
		if (isCurrentConversation()) publishContext(port, working, settings)
	} finally {
		if (activeController === controller) activeController = null
		if (!delegated && port.run().status === 'streaming') port.setRun({ status: 'idle' })
		// Session ids die with a turn; the next turn reconnects and re-lists tools.
		await mcpBundle?.close()
		// A retried run owns the run state and drains itself; a run for a conversation
		// that is no longer on screen leaves its queue for when that chat is reopened.
		if (!delegated && isCurrentConversation() && !port.queuePaused()) void drainQueue(port)
		// A Stop parks the queue, and the row says why the chat is waiting rather than leaving
		// nothing behind. It is not a question the user answers here — the queue itself is that.
		// A handover is not a Stop: this window may not decide what happens to a chat it no longer
		// owns, and the window that took it is the one that drains.
		const handedOver = stopStatus(controller.signal) === 'interrupted'
		if (!delegated && !offered && !handedOver && isCurrentConversation() && port.queuePaused()) {
			recordPause({ kind: 'queue' })
		}
	}
}
