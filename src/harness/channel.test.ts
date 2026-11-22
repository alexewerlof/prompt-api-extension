import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HarnessReport } from '../browser/protocol'

/**
 * The channel between the panel and the run host.
 *
 * Two documents share one `BroadcastChannel` in the browser, so the test stands in a tiny
 * in-process bus for it: every open "channel" is a listener on the same bus, and a post reaches
 * everyone but the sender. That is what the real channel does between two contexts, and it is
 * enough to prove the three rules that matter here — a reply is matched to its command, a missing
 * host is a timeout rather than a hang, and a handler that throws is a failed reply.
 *
 * The module is re-imported per test because it keeps one client channel in module scope; a shared
 * client would still be pointed at the previous test's closed bus.
 */

type Listener = (data: unknown) => void

let opens: Array<{ listener: Listener; closed: boolean }> = []

class FakeBroadcastChannel {
	#entry: { listener: Listener; closed: boolean }
	onmessage: ((event: MessageEvent<unknown>) => void) | null = null

	constructor(readonly name: string) {
		const entry = {
			listener: (data: unknown) => this.onmessage?.({ data } as MessageEvent<unknown>),
			closed: false,
		}
		this.#entry = entry
		opens.push(entry)
	}

	postMessage(data: unknown): void {
		// Asynchronous, like the real channel: a command posted before the reply is awaited must
		// still arrive, and a synchronous bus would hide an ordering bug.
		queueMicrotask(() => {
			for (const entry of opens) {
				if (entry === this.#entry || entry.closed) continue
				entry.listener(data)
			}
		})
	}

	close(): void {
		this.#entry.closed = true
	}
}

const report: HarnessReport = {
	ready: true,
	href: 'chrome-extension://x/harness.html',
	startedAt: 1,
	session: 'injected',
}

/** A fresh copy of the module, on a fresh bus. */
async function channelModule() {
	vi.resetModules()
	globalThis.BroadcastChannel = FakeBroadcastChannel as unknown as typeof BroadcastChannel
	return import('./channel')
}

beforeEach(() => {
	opens = []
})

afterEach(() => {
	globalThis.BroadcastChannel = undefined as unknown as typeof BroadcastChannel
})

describe('the run channel', () => {
	it('names its channel after the database channel convention', async () => {
		const { RUN_CHANNEL } = await channelModule()
		expect(RUN_CHANNEL).toBe('local-browser-ai:run')
	})

	it('answers a command with the host report', async () => {
		const { askRun, serveRunChannel } = await channelModule()
		const stop = serveRunChannel(async () => report)
		try {
			await expect(askRun({ type: 'ping' })).resolves.toEqual(report)
		} finally {
			stop()
		}
	})

	it('matches each reply to the command that asked', async () => {
		const { askRun, serveRunChannel } = await channelModule()
		// Two *questions* in flight at once happens in practice: a click and a boot probe can
		// overlap, and a single shared pending slot would cross their answers.
		const stop = serveRunChannel(async () => ({ ...report, startedAt: 2 }))
		try {
			const [first, second] = (await Promise.all([
				askRun({ type: 'ping' }),
				askRun({ type: 'ping' }),
			])) as HarnessReport[]
			expect(first?.startedAt).toBe(2)
			expect(second?.startedAt).toBe(2)
		} finally {
			stop()
		}
	})

	it('turns a missing host into a timeout rather than a hang', async () => {
		const { askRun } = await channelModule()
		// Nothing is serving. A click in this state must fail fast; five seconds of silence reads as
		// a broken button.
		await expect(askRun({ type: 'ping' }, 20)).rejects.toThrow(/did not answer/)
	})

	it('reports a host that exists but has not booted as not ready', async () => {
		const { runHostStatus, serveRunChannel } = await channelModule()
		const stop = serveRunChannel(async () => ({ ...report, ready: false }))
		try {
			await expect(runHostStatus(50)).resolves.toBeNull()
		} finally {
			stop()
		}
	})

	it('reports a booted host, and an absent one, without throwing', async () => {
		const { runHostStatus, serveRunChannel } = await channelModule()
		const stop = serveRunChannel(async () => report)
		try {
			await expect(runHostStatus(50)).resolves.toEqual(report)
		} finally {
			stop()
		}
		await expect(runHostStatus(20)).resolves.toBeNull()
	})

	it('turns a handler failure into a failed reply', async () => {
		const { askRun, serveRunChannel } = await channelModule()
		const stop = serveRunChannel(async () => {
			throw new Error('the tree did not load')
		})
		try {
			await expect(askRun({ type: 'ping' }, 50)).rejects.toThrow(/tree did not load/)
		} finally {
			stop()
		}
	})

	it('ignores a message that is not a command envelope', async () => {
		const { askRun, serveRunChannel, RUN_CHANNEL } = await channelModule()
		let handled = 0
		const stop = serveRunChannel(async () => {
			handled += 1
			return report
		})
		try {
			const noise = new FakeBroadcastChannel(RUN_CHANNEL) as unknown as BroadcastChannel
			noise.postMessage({ hello: 'world' })
			noise.postMessage({ id: 7, command: { type: 'ping' } })
			await expect(askRun({ type: 'ping' })).resolves.toEqual(report)
			expect(handled).toBe(1)
			noise.close()
		} finally {
			stop()
		}
	})
})
