/**
 * The panel's side of the host link, kept tiny so both sides can import it without a cycle.
 *
 * `src/state/chat.ts` needs two things from the host: "am I a view?" and "ask it this". Both live
 * here, with no store and no `chat.ts` import, so `chat.ts` can depend on this file while
 * `src/state/chat-host.ts` (which *does* need the stores) depends on both. Putting the flag in
 * `chat.ts` and reading it from `chat.ts` would be fine; putting it in `chat-host.ts` would make the
 * two modules import each other.
 */

import type { HostCommand, HostSnapshot } from '../harness/wire'

/** True when the run host owns the chat and this document is only showing it. */
let attached = false

/** Whether this document is a view rather than the writer. */
export function isAttached(): boolean {
	return attached
}

/**
 * The transport, installed by `chat-host.ts`.
 *
 * A function rather than an import so this module stays free of `channel.ts`: the flags are read on
 * every action, including in a document that never attaches, and a module that opened a
 * `BroadcastChannel` on import would open one in the worker too.
 */
let send: ((command: HostCommand) => Promise<HostSnapshot | null>) | null = null

/** Install the transport. `null` detaches. */
export function bindHost(sender: ((command: HostCommand) => Promise<HostSnapshot | null>) | null): void {
	attached = sender !== null
	send = sender
}

/**
 * Ask the host to do something, and let it update the view.
 *
 * A command that fails is swallowed: the host answers with a snapshot on the next push anyway, so a
 * thrown error here would only duplicate a report the user is already reading in the transcript.
 * Never rejects, so a caller may `void` it.
 */
export async function askHost(command: HostCommand): Promise<HostSnapshot | null> {
	if (!send) return null
	try {
		return await send(command)
	} catch (error) {
		// A host that went away mid-command is the one case worth a line, and it is not a defect:
		// see `slm-harness` — a local server (and a document) can disappear at any moment.
		console.debug('[lbai] the run host did not answer', error)
		return null
	}
}
