import { describe, expect, it } from 'vitest'
import type { ChatEventBody } from '../core/log/events'
import type { MessagePart } from '../core/types'
import { applyStreamEvent, createStreamState, logFinishedParts, mergeTotalUsage, type StreamHooks } from './stream'

/**
 * The answer's reducer, without a model, a database or a panel.
 *
 * Everything here was previously only reachable by standing up a fake server and watching the
 * transcript, which is why the rules that matter — one line per finished part, a step's own
 * usage, a tool call closing the text before it — were only covered indirectly by the browser
 * suite. The reducer is where those rules live now.
 */

function harness(seeded: MessagePart[] = []) {
	const logs: ChatEventBody[][] = []
	const commits: boolean[] = []
	const firstTokens: number[] = []
	const hooks: StreamHooks = {
		commit: (immediate) => commits.push(immediate),
		log: (bodies) => logs.push([...bodies]),
		firstToken: (at) => firstTokens.push(at),
		toolInfo: () => undefined,
	}
	const state = createStreamState(seeded, { startedAt: 1000, messageId: 'msg_a', turnId: 'msg_u' })
	const send = (event: { type: string } & Record<string, unknown>) => applyStreamEvent(state, event, hooks)
	/** Every line written so far, flattened. */
	const lines = () => logs.flat()
	return { state, hooks, send, logs, lines, commits, firstTokens }
}

describe('the stream reducer', () => {
	it('keeps consecutive text deltas in one part', () => {
		const h = harness()
		h.send({ type: 'text-delta', text: 'Hello ' })
		h.send({ type: 'text-delta', text: 'world' })
		expect(h.state.parts).toEqual([{ type: 'text', text: 'Hello world' }])
		// Nothing is a line yet: a part is a line when it stops growing.
		expect(h.lines()).toEqual([])
	})

	it('records the first token once, which is when the time bound starts', () => {
		const h = harness()
		h.send({ type: 'text-delta', text: 'a' })
		h.send({ type: 'text-delta', text: 'b' })
		h.send({ type: 'reasoning-delta', text: 'thinking' })
		expect(h.firstTokens).toHaveLength(1)
		expect(h.state.firstTokenAt).toBeTypeOf('number')
	})

	it('commits a delta lazily and a structural change at once', () => {
		const h = harness()
		h.send({ type: 'text-delta', text: 'a' })
		h.send({ type: 'tool-call', toolCallId: 'c1', toolName: 'shell', input: {} })
		expect(h.commits).toEqual([false, true])
	})

	it('closes the text before a tool call, and logs the call', () => {
		const h = harness()
		h.send({ type: 'text-delta', text: 'Let me look.' })
		h.send({ type: 'tool-call', toolCallId: 'c1', toolName: 'shell', input: { command: 'ls' } })
		expect(h.state.parts.map((part) => part.type)).toEqual(['text', 'tool-call'])
		const appended = h.lines().filter((line) => line.type === 'part.appended')
		expect(appended).toHaveLength(1)
		expect(appended[0]).toMatchObject({ type: 'part.appended', messageId: 'msg_a', index: 0 })
		const call = h.lines().find((line) => line.type === 'tool.call')
		expect(call).toMatchObject({ type: 'tool.call', messageId: 'msg_a', toolCallId: 'c1', toolName: 'shell' })
	})

	it('marks a tool call complete and error without repeating the call', () => {
		const h = harness()
		h.send({ type: 'tool-call', toolCallId: 'c1', toolName: 'shell', input: {} })
		h.send({ type: 'tool-result', toolCallId: 'c1', output: { ok: true } })
		h.send({ type: 'tool-call', toolCallId: 'c2', toolName: 'shell', input: {} })
		h.send({ type: 'tool-error', toolCallId: 'c2', error: new Error('nope') })

		const calls = h.state.parts.filter((part) => part.type === 'tool-call')
		expect(calls[0]).toMatchObject({ state: 'complete', output: { ok: true } })
		expect(calls[1]).toMatchObject({ state: 'error', error: 'nope' })
		const results = h.lines().filter((line) => line.type === 'tool.result')
		expect(results).toHaveLength(2)
		expect(results[1]).toMatchObject({ state: 'error', error: 'nope' })
	})

	it('adds a step’s own usage without making it a running total', () => {
		const h = harness()
		h.send({
			type: 'finish-step',
			usage: { inputTokens: 100, outputTokens: 10, outputTokenDetails: { reasoningTokens: 3 } },
		})
		h.send({
			type: 'finish-step',
			usage: { inputTokens: 200, outputTokens: 20, inputTokenDetails: { cacheReadTokens: 150 } },
		})
		const steps = h.lines().filter((line) => line.type === 'step.finished')
		expect(steps).toHaveLength(2)
		// Each line is its own call, numbered in order.
		expect(steps[0]).toMatchObject({ step: 1, usage: { inputTokens: 100, outputTokens: 10, reasoningTokens: 3 } })
		expect(steps[1]).toMatchObject({
			step: 2,
			usage: { inputTokens: 200, outputTokens: 20, cachedInputTokens: 150 },
		})
		// The answer's total lives in the state, which is what `turn.finished` reports.
		expect(h.state.steps).toBe(2)
		expect(h.state.usage).toMatchObject({ inputTokens: 300, outputTokens: 30, reasoningTokens: 3 })
		expect(h.state.outputTokens).toBe(30)
	})

	it('seeds a continued answer so its figures stay totals', () => {
		const state = createStreamState([], {
			startedAt: 0,
			messageId: 'm',
			turnId: 'u',
			continued: true,
			usage: { inputTokens: 500, outputTokens: 40, exact: true },
		})
		const hooks: StreamHooks = {
			commit: () => {},
			log: () => {},
			firstToken: () => {},
			toolInfo: () => undefined,
		}
		applyStreamEvent(state, { type: 'finish-step', usage: { inputTokens: 10, outputTokens: 5 } }, hooks)
		expect(state.usage).toMatchObject({ inputTokens: 510, outputTokens: 45, exact: true })
	})

	it('starts a fresh answer from zero rather than from a previous run', () => {
		const state = createStreamState([{ type: 'text', text: 'old' }], {
			startedAt: 0,
			messageId: 'm',
			turnId: 'u',
			usage: { inputTokens: 500, outputTokens: 40, exact: true },
		})
		// A regenerate is a new answer, so a seeded part is not a seeded total.
		expect(state.usage).toEqual({ inputTokens: 0, outputTokens: 0, exact: false })
		// The part is on screen but already logged, so it can never be logged twice.
		expect(state.logged).toBe(1)
	})

	it('gives a reasoning trace and the answer after it their own parts', () => {
		const h = harness()
		h.send({ type: 'reasoning-delta', text: 'First, ' })
		h.send({ type: 'reasoning-delta', text: 'think.' })
		h.send({ type: 'reasoning-end' })
		h.send({ type: 'text-delta', text: 'Answer.' })
		expect(h.state.parts.map((part) => part.type)).toEqual(['reasoning', 'text'])
		// The trace became a line at `reasoning-end`, not at the end of the run.
		expect(h.lines().filter((line) => line.type === 'part.appended')).toHaveLength(1)
	})

	it('appends an error part and finishes the text before it', () => {
		const h = harness()
		h.send({ type: 'text-delta', text: 'partial' })
		h.send({ type: 'error', error: new Error('network down') })
		const parts = h.state.parts.map((part) => part.type)
		expect(parts).toEqual(['text', 'error'])
		expect(h.lines().filter((line) => line.type === 'part.appended')).toHaveLength(2)
	})

	it('ignores an event it does not act on', () => {
		const h = harness()
		h.send({ type: 'start' })
		h.send({ type: 'source', value: {} })
		h.send({ type: 'finish' })
		expect(h.state.parts).toEqual([])
		expect(h.lines()).toEqual([])
	})

	it('never logs a page reference or a tool call as a paragraph', () => {
		const seeded: MessagePart[] = [
			{ type: 'page-ref', pageId: 'p1' },
			{ type: 'text', text: 'Read this.' },
		]
		const h = harness([])
		// Two parts already on screen, neither logged yet.
		h.state.parts.push(...seeded)
		h.state.logged = 0
		logFinishedParts(h.state, h.hooks)
		const appended = h.lines().filter((line) => line.type === 'part.appended')
		expect(appended).toHaveLength(1)
		expect(appended[0]).toMatchObject({ index: 1, part: { type: 'text' } })
	})

	it('marks the part a Stop cut short as partial', () => {
		const h = harness()
		h.send({ type: 'text-delta', text: 'half a sent' })
		logFinishedParts(h.state, h.hooks, true)
		const appended = h.lines().filter((line) => line.type === 'part.appended')
		expect(appended[0]).toMatchObject({ partial: true })
	})

	it('does not log the same part twice', () => {
		const h = harness()
		h.send({ type: 'text-delta', text: 'once' })
		logFinishedParts(h.state, h.hooks)
		logFinishedParts(h.state, h.hooks)
		expect(h.lines().filter((line) => line.type === 'part.appended')).toHaveLength(1)
	})
})

describe('the answer\u2019s usage', () => {
	const fresh = () => createStreamState([], { startedAt: 0, messageId: 'm', turnId: 'u' })

	it('lets the provider\u2019s total replace the sum of the steps', () => {
		// A server may report per-call figures that do not add up; its own total is the truth.
		const state = fresh()
		state.usage = { inputTokens: 300, outputTokens: 30, exact: false }
		mergeTotalUsage(state, { inputTokens: 280, outputTokens: 25 })
		expect(state.usage).toMatchObject({ inputTokens: 280, outputTokens: 25, exact: true })
	})

	it('adds a continue run to what the answer already had', () => {
		const state = fresh()
		mergeTotalUsage(
			state,
			{ inputTokens: 100, outputTokens: 10 },
			{
				continued: true,
				seed: { inputTokens: 500, outputTokens: 40, exact: true },
			},
		)
		expect(state.usage).toMatchObject({ inputTokens: 600, outputTokens: 50 })
	})

	it('keeps the output count about this run, which is what the token rate describes', () => {
		// The answer's figures are cumulative, but 12 tok/s describes the part that just streamed.
		const state = fresh()
		mergeTotalUsage(
			state,
			{ inputTokens: 100, outputTokens: 10 },
			{
				continued: true,
				seed: { inputTokens: 500, outputTokens: 40, exact: true },
			},
		)
		expect(state.usage.outputTokens).toBe(50)
		expect(state.outputTokens).toBe(10)
	})

	it('leaves the figures alone when the provider reported none', () => {
		const state = fresh()
		state.usage = { inputTokens: 7, outputTokens: 3, exact: true }
		mergeTotalUsage(state, undefined)
		mergeTotalUsage(state, {})
		expect(state.usage).toEqual({ inputTokens: 7, outputTokens: 3, exact: true })
	})

	it('falls back to the step totals for a figure the provider did not report', () => {
		const state = fresh()
		state.usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 12, exact: false }
		mergeTotalUsage(state, { inputTokens: 10, outputTokens: 2 })
		// A missing reasoning count does not erase the one the steps reported.
		expect(state.usage.reasoningTokens).toBe(12)
	})
})
