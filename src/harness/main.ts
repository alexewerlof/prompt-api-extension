/**
 * The harness document's entry point: the run host, without a surface.
 *
 * This page is loaded by `chrome.offscreen` from the worker, so it is created without a
 * window, never paints and outlives every panel (`ARCHITECTURE.md` §5). What it has that a
 * service worker does not is a DOM — which the capture pipeline needs — and a lifetime that no
 * user gesture can end. What it lacks is every extension API except `chrome.runtime`, so tabs,
 * permissions and session storage are asked for through the worker over messages.
 *
 * **This is a composition root, not a library.** It is one of the two files in `src/harness`
 * that may name a store (the other is `bind.ts`, the adapter): its whole job is to start the
 * shared modules a run needs and then hand the document over to the loop. Everything the loop
 * itself does arrives through `RunPort`, so the loop can be tested without any of this.
 *
 * Today it boots settings and answers `harness.ping`, which is the smallest thing that proves
 * the document can be created, load a shared module and talk to the worker. The loop moves here
 * in the next slice, and nothing in this file should have to change shape to receive it.
 */

import { initSettings } from '../state/settings'
import { initFilesystem } from '../state/fs/fs'
import { initAgents } from '../state/agents'
import { initSkills } from '../state/skills'
import { sessionTransport } from '../platform/storage'
import { isHarnessEnvelope, type HarnessReport, type HarnessResponse } from '../browser/protocol'
import { getChrome } from '../platform/chrome'
import { bindWorkerSession } from './session'
import { isOwning, startHost } from './host'

/** When this document started, so a log line can say how long boot took. */
const startedAt = Date.now()

/** True once the shared modules are loaded. `harness.ping` reports it rather than assuming it. */
let ready = false

/** Why the last boot failed, when it did. Present only so a report can say "not yet" with a reason. */
let failure: string | undefined

/**
 * Boot what the run needs, once.
 *
 * The order is the dependency order and nothing else can be moved:
 *
 * 1. **The session area**, before anything reads the tree. `/tmp` is a mount in
 *    `chrome.storage.session`, which this document does not have, so the transport is pointed at
 *    the worker first — a tree that loaded into memory first would be the wrong tree.
 * 2. **Settings**, because everything else reads them: the model, the tools, the budget.
 * 3. **The filesystem**, which is where the shell works and where a page is read.
 * 4. **The catalogues**, so a run can name the agent that answers and the skills it may follow.
 *
 * A failure is recorded and leaves `ready` false: the worker's probe then keeps reporting "not
 * running", which is the truth, and the panel's own boot is untouched — a harness that cannot
 * start must never be a reason a chat does not open.
 */
async function boot(): Promise<void> {
	try {
		bindWorkerSession()
		await initSettings()
		await initFilesystem()
		await initAgents()
		await initSkills()
		ready = true
		console.info('[lbai] harness document ready', location.href)
		// **The loop moves here.** Everything above is what a run reads; `startHost` is what makes
		// this document the chat's one writer, so an answer keeps going when the panel closes.
		//
		// `ownsLog` comes from the host itself, not from this call site: the same fact has to reach
		// two transports (the channel *and* the worker's `harness.ping`), and two places stating it
		// is how they come to disagree about which document runs the chat.
		await startHost(() => report())
	} catch (error) {
		failure = error instanceof Error ? error.message : String(error)
		console.error('[lbai] harness document could not start', error)
	}
}

/** What this document is, as it would answer. */
function report(): HarnessReport {
	return {
		ready,
		href: location.href,
		startedAt,
		// Which area `/tmp` really has. In the offscreen document this must be `injected`: it
		// reports the choice instead of the code asserting that the transport was taken.
		session: sessionTransport(),
		// The one fact a panel must not guess: a document that booted but is not serving is a page,
		// and a panel that pointed its view at one would leave nobody running the loop.
		...(isOwning() ? { ownsLog: true } : {}),
		...(failure ? { failure } : {}),
	}
}

/**
 * Answer the worker.
 *
 * `runtime.sendMessage` reaches every extension context, so the flag is the whole guard: a
 * message without it belongs to the panel's RPC or the worker's events, and answering it would
 * be a second responder for a question nobody asked here.
 *
 * Guarded because this page also runs as an ordinary web page — the e2e harness opens it beside
 * the panel to exercise the channel without `chrome.offscreen`, and a top-level `chrome.*`
 * access would throw there before the first line of boot.
 */
const extensionApi = getChrome()
extensionApi?.runtime?.onMessage?.addListener((message: unknown, _sender, sendResponse) => {
	if (!isHarnessEnvelope(message)) return false
	if (message.request.type === 'harness.ping') {
		const response: HarnessResponse = { ok: true, value: report() }
		sendResponse(response)
	}
	return false
})

/**
 * **One server for the channel, and it is the host's** (`./host.ts`).
 *
 * An earlier version answered `ping` here as well, and the two responders made the same request
 * resolve twice: `BroadcastChannel` delivers to every listener, so the panel got whichever reply
 * arrived first — the one that knew only `ping`, for a `hello`. That is exactly the class of bug a
 * second responder causes, and the reason `runtime.sendMessage` has a flag per pair of peers.
 *
 * `ping` therefore goes through the host too, which answers a `HarnessReport` like anything else.
 * Until the host is up nothing answers on this channel, and a panel that cannot reach a host stays
 * the writer — which is the safe direction.
 */

void boot()
