import type { ContextPart } from '../context/assembly'
import type {
	AttachmentKind,
	ChatMessage,
	ConversationSummary,
	ErrorKind,
	MessageStatus,
	ModelRef,
	PromptTab,
	ReasoningPart,
	TextPart,
	ThinkingSelection,
	Usage,
} from '../types'

/**
 * A chat is an append-only log.
 *
 * Every fact about a conversation — its title, each user turn, each answer, each reasoning
 * trace, each tool call and its result, the system prompt that was actually sent, each
 * compaction — is one immutable line. The transcript is a fold over those lines, which is
 * why an earlier turn can never be rewritten: there is no operation that could.
 *
 * The shape is JSON, one object per line, so a chat exports as JSONL and can be read by
 * anything that can read a log. `seq` orders the lines within one chat; `at` is the moment
 * the line was written.
 *
 * What a line *does not* carry is deliberate:
 *
 *   - the chat's id, because it is the name of the log rather than a fact in it;
 *   - the streamed text of an answer, which arrives one *part* at a time rather than one
 *     token at a time (`part.appended`). A log that recorded deltas would be mostly
 *     prefixes, and an export would have to reassemble them to be readable.
 */

/** The parts a message can carry. Tool calls are logged separately, as call and result. */
export type LoggedPart = TextPart | ReasoningPart | Extract<ChatMessage['parts'][number], { type: 'error' }>

/** A chat's summary, as far as the log is concerned. */
export interface ChatCreatedEvent {
	type: 'chat.created'
	title: string
	model: ModelRef | null
	createdAt: number
}

export interface ChatRetitledEvent {
	type: 'chat.retitled'
	title: string
}

export interface ChatModelEvent {
	type: 'chat.model'
	model: ModelRef | null
}

/**
 * The agent a chat answers with, or null for the base prompt and every enabled tool.
 *
 * A chat-level fact rather than a per-turn one, like `chat.model`: it is what the composer shows
 * and what the next turn will use. The prompt it produced is on `request.sent`, so a chat that
 * switched agents mid-way is still auditable run by run.
 */
export interface ChatAgentEvent {
	type: 'chat.agent'
	agent: string | null
}

/** The skills a chat may use, by id. An empty list means none, which is a choice too. */
export interface ChatSkillsEvent {
	type: 'chat.skills'
	skills: string[]
}

/**
 * One user turn: the prompt as the user sent it, the pages that joined it, and the tab that
 * was beside the panel at the moment they pressed Submit.
 */
export interface TurnStartedEvent {
	type: 'turn.started'
	/** The user message this turn opens. */
	messageId: string
	text: string
	createdAt: number
	promptTemplateId?: string
	tab?: PromptTab
	/** Pages claimed by this message, in the order their blocks were frozen. */
	pages: Array<{ pageId: string; handle: string }>
}

/** The assistant message a turn — or a regenerate — opens. */
export interface MessageStartedEvent {
	type: 'message.started'
	messageId: string
	createdAt: number
}

/**
 * What the model was asked, once per run.
 *
 * This is the line that makes the log a record of the *request* rather than of the chat UI:
 * the system prompt is assembled from the shipped prompt, the user's `~/system.md`, the agent's
 * paragraph, the open-tab hint and archived page blocks, and it exists nowhere else once the
 * request is gone.
 *
 * One line per run rather than per model call: a turn with tools makes several calls that share
 * this prompt, so the calls are `step.finished` below and the request they answer is recorded
 * once. A continued answer — a second run over the same message — adds its own line, because the
 * prompt it was given is not the one the first run received.
 */
export interface RequestSentEvent {
	type: 'request.sent'
	turnId: string
	model: ModelRef
	system: string
	/** The token breakdown the context meter showed, so the two can never disagree. */
	parts: Array<Pick<ContextPart, 'id' | 'label' | 'tokens'>>
	tools: string[]
	/** The agent whose instructions this request carried, when one was selected. */
	agent?: string
	/** The skills its `## Skills` block listed. Absent when the block was not sent. */
	skills?: string[]
	maxOutputTokens?: number
	thinking?: ThinkingSelection
}

/**
 * One completed model call.
 *
 * `usage` is that call's own: the prompt it was given and what it wrote. The answer's total is
 * on `turn.finished`, so a step's figure is never a running sum.
 */
export interface StepFinishedEvent {
	type: 'step.finished'
	turnId: string
	/** 1-based, so the calls of one run can be read in order. */
	step: number
	usage: Usage
}

/** A finished part of a message: a paragraph of answer, a reasoning trace, an error. */
export interface PartAppendedEvent {
	type: 'part.appended'
	messageId: string
	index: number
	part: LoggedPart
	/** True when the part was cut short by a Stop rather than written to its end. */
	partial?: boolean
}

export interface ToolCallEvent {
	type: 'tool.call'
	messageId: string
	toolCallId: string
	toolName: string
	input: unknown
	label?: string
	server?: string
}

export interface ToolResultEvent {
	type: 'tool.result'
	toolCallId: string
	state: 'complete' | 'error' | 'denied'
	output?: unknown
	error?: string
}

/** An answer that ended: complete, stopped, or failed. */
export interface TurnFinishedEvent {
	type: 'turn.finished'
	messageId: string
	status: MessageStatus
	model?: ModelRef
	usage?: Usage
	steps: number
	durationMs: number
}

/** The answer streamed, overflowed the window, and is being regenerated from scratch. */
export interface MessageResetEvent {
	type: 'message.reset'
	messageId: string
}

/** Regenerate: answers that are no longer part of the chat. */
export interface MessagesRetractedEvent {
	type: 'message.retracted'
	messageIds: string[]
}

export interface ChatSummarizedEvent {
	type: 'chat.summarized'
	summary: ConversationSummary
}

/** A page or paste joined the chat. The block is the frozen prompt text, kept for export. */
export interface PageAttachedEvent {
	type: 'page.attached'
	pageId: string
	handle: string
	kind: AttachmentKind
	title: string
	url: string
	block: string
}

export interface PageRemovedEvent {
	type: 'page.removed'
	pageId: string
}

/**
 * One message of a chat that predates the log, copied verbatim.
 *
 * Only the v6 upgrade writes this: it is how chats stored as a whole `Conversation` keep
 * every field (a usage total, a step count, a template badge) without inventing events that
 * would have to guess them. A log that contains one still folds to the same transcript, and
 * an import of a v1 export reads the same way.
 */
export interface MessageImportedEvent {
	type: 'message.imported'
	message: ChatMessage
}

export type ChatEventBody =
	| ChatCreatedEvent
	| ChatRetitledEvent
	| ChatModelEvent
	| ChatAgentEvent
	| ChatSkillsEvent
	| TurnStartedEvent
	| MessageStartedEvent
	| RequestSentEvent
	| StepFinishedEvent
	| PartAppendedEvent
	| ToolCallEvent
	| ToolResultEvent
	| TurnFinishedEvent
	| MessageResetEvent
	| MessagesRetractedEvent
	| ChatSummarizedEvent
	| PageAttachedEvent
	| PageRemovedEvent
	| MessageImportedEvent

/** A line of the log: a body plus where it sits. */
export type ChatEvent = ChatEventBody & { at: number }

/** One stored row: the line, keyed by the chat it belongs to and its position in it. */
export interface ChatEventRow {
	conversationId: string
	seq: number
	event: ChatEvent
}

/**
 * What a chat is without folding its log: the fields a list has to show.
 *
 * Denormalised on purpose. The drawer and `/var/chats` need a title, a date and a message
 * count without reading every event of every chat, so the header is maintained in the same
 * transaction as the append that changed it. It is a cache of the log, never a second truth.
 */
export interface ChatHeader {
	id: string
	title: string
	createdAt: number
	updatedAt: number
	model: ModelRef | null
	/** Newest message timestamp, for the history order. */
	lastMessageAt: number
	messageCount: number
	summary: ConversationSummary | null
	/** The highest `seq` written, so the next line knows its number without a scan. */
	lastSeq: number
	/** Characters of log written so far, so a listing can say how big the chat is. */
	bytes: number
}

/** An error's kind, re-exported so a caller that builds a log line needs one import. */
export type { ErrorKind }
