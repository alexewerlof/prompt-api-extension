/**
 * What a streamed answer becomes, as one pure step per event.
 *
 * This is the half of a run that decides what the transcript and the log contain: which part a
 * delta belongs to, when a part stops growing and becomes a line, what a model call's usage adds
 * up to. It was a `switch` inside `runTurn`, which meant the only way to test "two text deltas
 * make one part" was to stand up a model, a database and a panel.
 *
 * So it is a reducer: `applyStreamEvent` takes the answer's parts and one event from the AI SDK's
 * full stream, and does exactly what the loop used to do. Everything it cannot know — how to
 * commit a frame, how to write a log line, what a tool's label is — arrives through `hooks`, which
 * is also what keeps it usable from a document that has no panel.
 *
 * The rule that shapes all of it: **a part is a line when it stops growing.** A delta extends the
 * last part; a tool call, a finished reasoning trace and the end of the run each close one. That
 * is why the log holds one `part.appended` per paragraph rather than one per token, and why an
 * export has no prefixes to reassemble.
 */

import type { ChatMessage, MessagePart, Usage } from '../core/types'
import type { ChatEventBody } from '../core/log/events'
import { toAppError } from '../providers/errors'
import { now } from '../core/util'

/** One step's own usage, as the provider reported it. */
export interface StepUsage {
	inputTokens?: number
	outputTokens?: number
	outputTokenDetails?: { reasoningTokens?: number }
	inputTokenDetails?: { cacheReadTokens?: number }
}

/**
 * The events this reducer acts on. Anything else in the SDK's stream is ignored, so a new SDK
 * event cannot break a run by arriving.
 */
type StreamEventType =
	| 'text-delta'
	| 'reasoning-delta'
	| 'reasoning-end'
	| 'tool-call'
	| 'tool-result'
	| 'tool-error'
	| 'finish-step'
	| 'error'

/** The answer being built, and the facts about the run so far. */
export interface StreamState {
	/** The assistant message these parts belong to: the id every log line needs. */
	messageId: string
	/** The user message this run answers, recorded on `step.finished`. */
	turnId: string
	/** The message's parts, in order. Mutated in place: the log and the transcript read the same array. */
	parts: MessagePart[]
	/** Index of the first part that has not become a log line yet. */
	logged: number
	/** Model calls finished in this run. */
	steps: number
	/** The answer's usage across its runs. */
	usage: Usage
	/** Output tokens this run wrote, which is what the panel's token rate describes. */
	outputTokens: number
	/** When the first output arrived, which is when the time bound starts counting. */
	firstTokenAt?: number
	/** When the run started, for a reasoning trace's duration. */
	startedAt: number
}

export interface StreamHooks {
	/** Commit the parts on screen. `now` skips the throttle, for a structural change. */
	commit(immediate: boolean): void
	/** Append lines to the chat's log. */
	log(bodies: readonly ChatEventBody[]): void
	/** The MCP label and server of a tool, when it came from one. */
	toolInfo(toolName: string): { label?: string; server?: string } | undefined
	/** The model produced its first output, so the time bound starts here. */
	firstToken(at: number): void
}

/** A fresh state for one run, seeded from the answer it is continuing. */
export function createStreamState(
	parts: MessagePart[],
	options: {
		startedAt: number
		messageId: string
		turnId: string
		usage?: Usage
		/** True when this run adds to an answer an earlier run began. */
		continued?: boolean
	},
): StreamState {
	const usage =
		options.continued && options.usage ? { ...options.usage } : { inputTokens: 0, outputTokens: 0, exact: false }
	return {
		messageId: options.messageId,
		turnId: options.turnId,
		parts,
		logged: parts.length,
		steps: 0,
		usage,
		outputTokens: 0,
		startedAt: options.startedAt,
	}
}

/**
 * Write a line for every part that has stopped growing.
 *
 * A tool call is logged as its call and its result, and a page reference belongs to the user
 * message that claimed it, so neither is a `part.appended`. `partial` marks the part a Stop cut
 * short, so the fold can say the paragraph was unfinished rather than reprinting it as complete.
 */
export function logFinishedParts(state: StreamState, hooks: StreamHooks, partial = false): void {
	const bodies: ChatEventBody[] = []
	for (; state.logged < state.parts.length; state.logged += 1) {
		const part = state.parts[state.logged]
		if (!part || part.type === 'tool-call' || part.type === 'page-ref') continue
		bodies.push({
			type: 'part.appended',
			messageId: state.messageId,
			index: state.logged,
			part: { ...part },
			...(partial && state.logged === state.parts.length - 1 ? { partial: true } : {}),
		})
	}
	hooks.log(bodies)
}

/** The provider's own figures for one request, as the SDK reports them at the end. */
export interface TotalUsage {
	inputTokens?: number
	outputTokens?: number
	outputTokenDetails?: { reasoningTokens?: number }
	inputTokenDetails?: { cacheReadTokens?: number }
}

/**
 * Adopt the provider's own totals for the whole answer.
 *
 * Three rules, each of which was a bug when it was wrong:
 *
 * - **The provider's total beats the sum of the steps**, because a server may report a figure per
 *   call that does not add up to what it says the request cost. So this replaces, it does not add.
 * - **A continued answer adds this run to what the answer already had**, or the second segment
 *   would report only itself and the chat's figures would go backwards halfway through an answer.
 * - **The output count is about this run**, because that is what the panel's tokens-per-second
 *   describes: the rate belongs to the part that just streamed, not to the whole answer.
 *
 * A provider that reports neither token count leaves the state untouched rather than zeroing it.
 */
export function mergeTotalUsage(
	state: StreamState,
	total: TotalUsage | undefined,
	options: { seed?: Usage; continued?: boolean } = {},
): void {
	if (!total) return
	const input = total.inputTokens
	const output = total.outputTokens
	if (typeof input !== 'number' && typeof output !== 'number') return
	const seedInput = options.continued ? (options.seed?.inputTokens ?? 0) : 0
	const seedOutput = options.continued ? (options.seed?.outputTokens ?? 0) : 0
	state.usage = {
		inputTokens: seedInput + (input ?? 0),
		outputTokens: seedOutput + (output ?? 0),
		reasoningTokens: total.outputTokenDetails?.reasoningTokens ?? state.usage.reasoningTokens,
		cachedInputTokens: total.inputTokenDetails?.cacheReadTokens ?? state.usage.cachedInputTokens,
		exact: true,
	}
	if (typeof output === 'number') state.outputTokens = output
}

/** Apply one stream event. */
export function applyStreamEvent(
	state: StreamState,
	event: { type: string } & Record<string, unknown>,
	hooks: StreamHooks,
): void {
	const type = event.type as StreamEventType
	switch (type) {
		case 'text-delta': {
			markFirstToken(state, hooks)
			appendText(state, String(event.text ?? ''))
			hooks.commit(false)
			return
		}
		case 'reasoning-delta': {
			markFirstToken(state, hooks)
			const last = state.parts[state.parts.length - 1]
			const text = String(event.text ?? '')
			if (last?.type === 'reasoning') last.text += text
			else state.parts.push({ type: 'reasoning', text })
			hooks.commit(false)
			return
		}
		case 'reasoning-end': {
			const last = state.parts[state.parts.length - 1]
			if (last?.type === 'reasoning') last.durationMs = now() - state.startedAt
			// The trace is finished, so it is a line; the answer that follows starts a new one.
			logFinishedParts(state, hooks)
			hooks.commit(true)
			return
		}
		case 'tool-call': {
			// A tool call is output too: a model that opens with one has started working, so the
			// time bound runs from here when nothing was streamed before it.
			markFirstToken(state, hooks)
			// Whatever text came before the call is a finished part.
			logFinishedParts(state, hooks)
			const info = hooks.toolInfo(String(event.toolName ?? ''))
			state.parts.push({
				type: 'tool-call',
				toolCallId: String(event.toolCallId ?? ''),
				toolName: String(event.toolName ?? ''),
				input: event.input,
				state: 'running',
				...(info?.label ? { label: info.label } : {}),
				...(info?.server ? { server: info.server } : {}),
			})
			hooks.log([
				{
					type: 'tool.call',
					messageId: state.messageId,
					toolCallId: String(event.toolCallId ?? ''),
					toolName: String(event.toolName ?? ''),
					input: event.input,
					...(info?.label ? { label: info.label } : {}),
					...(info?.server ? { server: info.server } : {}),
				},
			])
			hooks.commit(true)
			return
		}
		case 'tool-result': {
			const toolCallId = String(event.toolCallId ?? '')
			const target = findToolCall(state, toolCallId)
			if (target) {
				target.state = 'complete'
				target.output = event.output
			}
			hooks.log([{ type: 'tool.result', toolCallId, state: 'complete', output: event.output }])
			hooks.commit(true)
			return
		}
		case 'tool-error': {
			const toolCallId = String(event.toolCallId ?? '')
			const message = event.error instanceof Error ? event.error.message : String(event.error)
			const target = findToolCall(state, toolCallId)
			if (target) {
				target.state = 'error'
				target.error = message
			}
			hooks.log([{ type: 'tool.result', toolCallId, state: 'error', error: message }])
			hooks.commit(true)
			return
		}
		case 'finish-step': {
			const step = (event.usage ?? {}) as StepUsage
			state.steps += 1
			// One line per model call, carrying **that call's** usage: the prompt it was given and
			// what it wrote. Reading one line as "the request" needs it not to be a running total,
			// which is what `turn.finished` reports instead.
			const stepUsage: Usage = {
				inputTokens: step.inputTokens ?? 0,
				outputTokens: step.outputTokens ?? 0,
				reasoningTokens: step.outputTokenDetails?.reasoningTokens ?? 0,
				cachedInputTokens: step.inputTokenDetails?.cacheReadTokens ?? 0,
				exact: step.inputTokens !== undefined || step.outputTokens !== undefined,
			}
			state.usage = {
				inputTokens: (state.usage.inputTokens ?? 0) + stepUsage.inputTokens,
				outputTokens: (state.usage.outputTokens ?? 0) + stepUsage.outputTokens,
				reasoningTokens: (state.usage.reasoningTokens ?? 0) + (stepUsage.reasoningTokens ?? 0),
				cachedInputTokens: (state.usage.cachedInputTokens ?? 0) + (stepUsage.cachedInputTokens ?? 0),
				exact: stepUsage.exact,
			}
			state.outputTokens += stepUsage.outputTokens
			hooks.log([{ type: 'step.finished', turnId: state.turnId, step: state.steps, usage: stepUsage }])
			return
		}
		case 'error': {
			const error = toAppError(event.error)
			state.parts.push({ type: 'error', kind: error.kind, message: error.message, retryable: error.retryable })
			logFinishedParts(state, hooks)
			hooks.commit(true)
			return
		}
		default:
			// Every other SDK event (start, finish, span, source) says nothing a chat records.
			return
	}
}

function markFirstToken(state: StreamState, hooks: StreamHooks): void {
	if (state.firstTokenAt) return
	const at = now()
	state.firstTokenAt = at
	hooks.firstToken(at)
}

function appendText(state: StreamState, text: string): void {
	const last = state.parts[state.parts.length - 1]
	if (last?.type === 'text') last.text += text
	else state.parts.push({ type: 'text', text })
}

function findToolCall(state: StreamState, toolCallId: string) {
	return state.parts.find(
		(part): part is Extract<MessagePart, { type: 'tool-call' }> =>
			part.type === 'tool-call' && part.toolCallId === toolCallId,
	)
}

/** The answer with this run's parts, model and status applied. */
export function withStreamedParts(
	message: ChatMessage,
	state: StreamState,
	model: ChatMessage['model'] | null,
): ChatMessage {
	return { ...message, parts: [...state.parts], model: model ?? message.model }
}
