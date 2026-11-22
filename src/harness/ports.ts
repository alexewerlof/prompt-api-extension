/**
 * The seam between a run and the document that runs it.
 *
 * Everything the loop needs that is not a pure function of what the model said is
 * something a document has to do: read a store, commit a transcript, publish a meter,
 * write a log line, ask the user, open a tab, run a command. Phase 1 of the move
 * (`ARCHITECTURE.md` §5) draws that line so the loop can leave `src/state/chat.ts`
 * without taking a single `Store` with it.
 *
 * A run may only do three things through this port: **read** the facts it is composing
 * a prompt from, **publish** what it produced, and **reach** the outside world for a
 * tool. It may not name a store, a component, or `document` — which is what will let
 * the same loop run from the offscreen harness in phase 3, where the panel no longer
 * exists.
 *
 * `bind.ts` is the one file that turns this interface into today's stores. Everything
 * else in `src/harness` takes a `RunPort` as an argument.
 */

import type { ToolSet } from 'ai'
import type { AgentDefinition } from '../core/agents'
import type { ContextPart } from '../core/context/assembly'
import type { TokenBudget } from '../core/context/tokens'
import type { ChatEventBody } from '../core/log/events'
import type { InterruptedRun, RunPause } from '../core/run-pause'
import type { RunLimit } from '../core/run-limit'
import type { SkillMeta } from '../core/skills'
import type {
	AppSettings,
	Conversation,
	McpServerSettings,
	ModelRef,
	PageSnapshot,
	PageSource,
	PromptTab,
	ProviderSettings,
	QueuedPrompt,
} from '../core/types'
import type { ModelInfo } from '../providers/catalog'
import type { TabAttachment, ToolContext } from '../browser/tools'

/* --------------------------------------------------------------------- state */

export type RunStatus = 'idle' | 'streaming' | 'compacting'

/** What a failed or refused run reports to the panel. */
export interface RunError {
	kind: string
	message: string
	retryable: boolean
	hint?: string
}

/**
 * What the panel draws for the run in flight.
 *
 * Lives here rather than in `chat.ts` because the loop is what fills it: a run publishes
 * its state through the port, and the panel is one reader of it. A surface that is not
 * in the same document as the run reads the same shape over a message later.
 */
export interface RunState {
	status: RunStatus
	error?: RunError
	/** The answer this run is writing, so an offer can point Continue at it. */
	messageId?: string
	startedAt?: number
	firstTokenAt?: number
	finishedAt?: number
	outputTokens?: number
	tokensPerSecond?: number
	steps?: number
}

/** The context meter: one assembled request, as the panel shows it. */
export interface ContextSnapshot {
	parts: ContextPart[]
	usedTokens: number
	contextWindow: number
	compactionAt: number
	ratio: number
	budget: TokenBudget | null
}

/* ------------------------------------------------------------------ tools */

/** A tool failure the user may dismiss, keyed by server. */
export interface RunWarning {
	/** The server key, so the same server does not stack up warnings across turns. */
	id: string
	message: string
}

/** The friendly name and server of one MCP tool, for its call card. */
export interface McpToolInfoView {
	label: string
	server: string
}

/** Everything `buildMcpTools` hands back, structurally — the harness names none of it. */
export interface RunMcpBundle {
	tools: ToolSet
	/** Keyed by the model-facing tool name. */
	info: Map<string, McpToolInfoView>
	warnings: readonly RunWarning[]
	close: () => Promise<void>
}

/**
 * What a run records about itself so a reload knows where it got to.
 *
 * A union, not a status plus an optional field: a `paused` row without a pause would be a
 * question nobody can name, and `core/run-pause.ts` exists precisely so that cannot happen.
 */
export type RunMark =
	{ status: 'running'; messageId: string } | { status: 'paused'; messageId: string; pause: RunPause }

/* --------------------------------------------------------------------- host */

/**
 * The handful of facts only the document that owns the stores can answer.
 *
 * They are passed in rather than read from a module so `bind.ts` never imports
 * `chat.ts` (which imports it back), and so a test can drive the loop with plain
 * values. This is the part that becomes a `BroadcastChannel` message in phase 3.
 */
export interface RunHost {
	conversation(): Conversation
	commit(conversation: Conversation): void
	run(): RunState
	context(): ContextSnapshot
	setRun(state: RunState): void
	setRunLimit(limit: RunLimit | null): void
	setInterrupted(run: InterruptedRun | null): void
	setContext(snapshot: ContextSnapshot): void
	queuePaused(): boolean
}

/* --------------------------------------------------------------------- port */

/**
 * What a run may do outside itself.
 *
 * Read the two groups separately: the first is how the prompt is composed and what is
 * published afterwards; the second is what a tool reaches. Nothing here decides
 * anything — the decisions are in `request.ts` and `run.ts`.
 */
export interface RunPort {
	/* --- what the run reads */
	settings(): AppSettings
	conversation(): Conversation
	pages(): PageSnapshot[]
	agents(): readonly AgentDefinition[]
	skills(): readonly SkillMeta[]
	/** The skill ids a chat that never chose would use (the built-in set). */
	defaultSkills(): string[]
	/** The shipped prompt alone, before `~/system.md` is read. */
	builtInSystemPrompt(): string
	/**
	 * The request's system half: the shipped prompt plus the user's `~/system.md`.
	 *
	 * Read once per run, never per step — it is part of the prompt prefix, so a value
	 * that changed between two steps would throw the provider's cache away.
	 */
	readSystemPrompt(): Promise<string>
	context(): ContextSnapshot
	run(): RunState

	/* --- what the run publishes */
	commit(conversation: Conversation): void
	/** True when `id` is still the chat on screen, so a run that moved on only writes. */
	isCurrentConversation(id: string): boolean
	log(conversation: Conversation, bodies: readonly ChatEventBody[]): void
	setRun(state: RunState): void
	setRunLimit(limit: RunLimit | null): void
	setInterrupted(run: InterruptedRun | null): void
	setContext(snapshot: ContextSnapshot): void

	/* --- the one run fact a reload keeps */
	writeRun(conversationId: string, mark: RunMark): Promise<void>
	clearRun(conversationId: string): Promise<void>

	/* --- the write fence (`src/state/chat-claim.ts`) */
	/**
	 * True while this document may append to the chat it is showing.
	 *
	 * Synchronous on purpose: appends are fire-and-forget, so a gate that could only be consulted
	 * after an `await` is a gate a losing window passes.
	 */
	canWrite(): boolean
	/** The tenure this document holds `conversationId` under, or null when it does not hold it. */
	beginWrite(conversationId: string): number | null
	/** Whether `epoch` is still this document's tenure — asked between steps. */
	holdsWrite(conversationId: string, epoch: number): Promise<boolean>

	/* --- pages a turn claims */
	pendingPages(): PageSnapshot[]
	savePage(page: PageSnapshot): Promise<void>
	bindPages(pages: PageSnapshot[]): void

	/* --- the prompt queue */
	queuePaused(): boolean
	takeNextQueuedPrompt(conversationId: string): Promise<QueuedPrompt | null>
	restorePromptFront(conversationId: string, item: QueuedPrompt): Promise<void>

	/* --- the tools */
	/** Whether the enabled set contains the shell, which is what makes a page readable. */
	hasPageTools(ids: readonly string[]): boolean
	/** Tokens the enabled tool schemas cost this request, counted from the same shapes. */
	toolTokens(ids: readonly string[]): number
	/** Labels of the MCP servers whose tools are offered this turn. */
	mcpLabels(): readonly string[]
	buildTools(context: ToolContext, ids: readonly string[]): ToolSet
	buildMcpTools(context: ToolContext, servers: McpServerSettings[], signal: AbortSignal): Promise<RunMcpBundle>
	setMcpWarnings(warnings: readonly RunWarning[]): void
	requestApproval(toolCallId: string, toolName: string, input: unknown, signal?: AbortSignal): Promise<boolean>
	attachTab(tabId: number, signal?: AbortSignal, source?: PageSource): Promise<TabAttachment>
	remember(text: string): Promise<Awaited<ReturnType<ToolContext['remember']>>>
	runShell(command: string): Promise<Awaited<ReturnType<ToolContext['runShell']>>>
	/** A tab a tool opened: recorded on its card and grouped under its chat. */
	onToolTab(conversationId: string, toolCallId: string, tabId: number): void
	findPageByUrl(url: string): PageSnapshot | undefined
}

/** What the composer held when the user pressed Submit, frozen with the prompt. */
export interface TurnSelection {
	promptTemplateId?: string
	tab?: PromptTab
	agent?: string | null
	skills?: string[]
}

/** One model reference resolved against the settings in force. */
export interface ModelSelection {
	ref: ModelRef
	provider: ProviderSettings
	info: ModelInfo
}
