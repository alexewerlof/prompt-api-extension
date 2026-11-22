/**
 * The wire between the panel and the run host.
 *
 * A `BroadcastChannel` is the only transport that works in *both* places this code has to run:
 * two extension documents (the panel and the offscreen harness, same origin, same profile) and
 * two ordinary pages (the harness's own e2e mode, where there is no worker at all). The worker's
 * `runtime.sendMessage` is the extension's alternative, but it does not exist outside one, and
 * the harness document has only `chrome.runtime` — so a channel that both can open is what keeps
 * one transport instead of two.
 *
 * The shape is deliberately request/response rather than fire-and-forget: every command in this
 * system answers ("did the run start?", "what is the report?"), and a caller that cannot tell a
 * missing host from a slow one would have to invent a timeout in every action.
 *
 * `ARCHITECTURE.md` §5 has the plan this is the first piece of: commands go up, and what the panel
 * reads comes back down. Nothing here decides what a command *means* — that is `run.ts` and its
 * `RunPort`; this file only carries the bytes.
 */

import type { HarnessReport } from '../browser/protocol'
import type { HostCommand, HostUpdate } from './wire'

/**
 * The one channel both sides open.
 *
 * Named after the database channel's convention (`local-browser-ai:db`), so a reader can tell at
 * a glance which conversation a message belongs to.
 */
export const RUN_CHANNEL = 'local-browser-ai:run'

/**
 * What may be asked of the host.
 *
 * One command so far. It exists rather than being hypothetical because it is the question every
 * client asks first — "are you there, and did you finish booting" — and because it is the only one
 * whose answer needs no state: the harness's report is a fact about itself.
 */
export type RunCommand = { type: 'ping' } | HostCommand

/**
 * The answer to one command, tagged with the command's id.
 *
 * `value` is `unknown` because the two kinds of command answer different things: `ping` answers a
 * `HarnessReport`, every host command answers a `HostSnapshot` (or null). The caller knows which
 * it asked for, and a union here would only move the switch into this file.
 */
export type RunReply = { id: string; ok: true; value: unknown } | { id: string; ok: false; error: string }

/** What a command carries on the wire: the command plus the id its answer will name. */
interface RunEnvelope {
	command: RunCommand
	id: string
}

function isEnvelope(value: unknown): value is RunEnvelope {
	if (typeof value !== 'object' || value === null) return false
	const envelope = value as Partial<RunEnvelope>
	return typeof envelope.id === 'string' && typeof envelope.command === 'object' && envelope.command !== null
}

function isReply(value: unknown): value is RunReply {
	if (typeof value !== 'object' || value === null) return false
	const reply = value as Partial<RunReply>
	return typeof reply.id === 'string' && typeof reply.ok === 'boolean'
}

/**
 * Answer commands, as the host.
 *
 * Returns a function that stops listening. A handler that throws is reported as a failed reply
 * rather than an unhandled rejection: the caller is a panel action, and an action that silently
 * did nothing is worse than one that says why.
 */
export function serveRunChannel(handle: (command: RunCommand) => Promise<unknown>): () => void {
	if (typeof BroadcastChannel === 'undefined') return () => {}
	const channel = new BroadcastChannel(RUN_CHANNEL)
	channel.onmessage = (event: MessageEvent<unknown>) => {
		if (!isEnvelope(event.data)) return
		const { id, command } = event.data
		void handle(command)
			.then((value): RunReply => ({ id, ok: true, value }))
			.catch((error): RunReply => ({
				id,
				ok: false,
				error: error instanceof Error ? error.message : String(error),
			}))
			.then((reply) => channel.postMessage(reply))
	}
	return () => channel.close()
}

/** One client per document, with its own pending replies, so two callers cannot cross answers. */
interface RunClient {
	channel: BroadcastChannel
	pending: Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>
}

let client: RunClient | null = null
let sequence = 0

function openClient(): RunClient {
	if (!client) {
		const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
		const channel = new BroadcastChannel(RUN_CHANNEL)
		channel.onmessage = (event: MessageEvent<unknown>) => {
			if (!isReply(event.data)) return
			const entry = pending.get(event.data.id)
			if (!entry) return
			pending.delete(event.data.id)
			if (event.data.ok) entry.resolve(event.data.value)
			else entry.reject(new Error(event.data.error))
		}
		client = { channel, pending }
	}
	return client
}

/** A command nobody answered is a host that is not running, not a slow one. */
const DEFAULT_TIMEOUT_MS = 5_000

/**
 * Ask the host one question, and wait for its answer.
 *
 * A timeout is the only way to tell "no harness" from "a harness that is thinking": a
 * `BroadcastChannel` has no notion of a receiver, so a message to nobody is simply unheard. Five
 * seconds is generous for a question whose answer is a boot report, and short enough that a click
 * does not look broken.
 */
export function askRun(command: RunCommand, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
	const { channel, pending } = openClient()
	const id = `cmd_${(sequence += 1)}`
	return new Promise<unknown>((resolve, reject) => {
		const timer = setTimeout(() => {
			pending.delete(id)
			reject(new Error('The run host did not answer.'))
		}, timeoutMs)
		pending.set(id, {
			resolve: (value) => {
				clearTimeout(timer)
				resolve(value)
			},
			reject: (error) => {
				clearTimeout(timer)
				reject(error)
			},
		})
		const envelope: RunEnvelope = { id, command }
		channel.postMessage(envelope)
	})
}

/** Whether the host is up and has finished booting. Never throws: absent is an answer. */
export async function runHostStatus(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<HarnessReport | null> {
	try {
		const report = (await askRun({ type: 'ping' }, timeoutMs)) as HarnessReport
		return report.ready ? report : null
	} catch {
		return null
	}
}

/**
 * The push channel: the host saying "the view is out of date".
 *
 * Separate from the request channel because its traffic is the opposite shape — many small
 * one-way messages, no ids, drops are fine because the next one carries the whole truth. One
 * channel for both would make every push wait behind a command's reply.
 */
export const UPDATE_CHANNEL = 'local-browser-ai:run/updates'

/** Send one snapshot to every attached view. */
export function publishHostUpdate(update: HostUpdate): void {
	if (typeof BroadcastChannel === 'undefined') return
	// Opened per call rather than kept: a long-lived channel in the host would have to be closed
	// when the document goes away, and a `BroadcastChannel` is cheap to open.
	const channel = new BroadcastChannel(UPDATE_CHANNEL)
	channel.postMessage(update)
	channel.close()
}

/** Follow the host's snapshots. Returns a function that stops following. */
export function subscribeHostUpdates(listener: (update: HostUpdate) => void): () => void {
	if (typeof BroadcastChannel === 'undefined') return () => {}
	const channel = new BroadcastChannel(UPDATE_CHANNEL)
	channel.onmessage = (event: MessageEvent<unknown>) => {
		const data = event.data as Partial<HostUpdate> | null
		if (!data || typeof data.seq !== 'number' || !data.snapshot) return
		listener({ seq: data.seq, snapshot: data.snapshot })
	}
	return () => channel.close()
}
