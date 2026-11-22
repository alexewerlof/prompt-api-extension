import { describe, expect, it } from 'vitest'
import {
	EVENT_FLAG,
	HARNESS_FLAG,
	harnessMessage,
	isEventEnvelope,
	isHarnessEnvelope,
	isRpcEnvelope,
	RPC_FLAG,
} from './protocol'

/**
 * The three envelopes, and the one thing they have to get right: a listener must be able to say
 * "not mine" by looking at one property.
 *
 * `runtime.sendMessage` reaches every extension context — the panel, the worker and the offscreen
 * harness document — so a message without a flag of its own would be read by somebody it was not
 * for. Chrome keeps only the first listener that answers, which makes a wrong answer a silent
 * one: the harness would reply to the panel's RPC with its own report.
 */

describe('the harness envelope', () => {
	it('is not any of the other two', () => {
		const message = harnessMessage({ type: 'harness.ping' })
		expect(isHarnessEnvelope(message)).toBe(true)
		expect(isRpcEnvelope(message)).toBe(false)
		expect(isEventEnvelope(message)).toBe(false)
	})

	it('refuses the other two envelopes', () => {
		const rpc = { [RPC_FLAG]: true, request: { type: 'page.pending' } }
		const event = { [EVENT_FLAG]: true, event: { type: 'prompt.add' } }
		expect(isHarnessEnvelope(rpc)).toBe(false)
		expect(isHarnessEnvelope(event)).toBe(false)
	})

	it('refuses anything that is not an object with the flag', () => {
		expect(isHarnessEnvelope(null)).toBe(false)
		expect(isHarnessEnvelope(undefined)).toBe(false)
		expect(isHarnessEnvelope('harness.ping')).toBe(false)
		expect(isHarnessEnvelope({ request: { type: 'harness.ping' } })).toBe(false)
	})

	it('uses three distinct flags', () => {
		// A shared flag would be a message every listener answers, which is the failure above.
		expect(new Set([RPC_FLAG, EVENT_FLAG, HARNESS_FLAG]).size).toBe(3)
	})
})
