/**
 * The panel as a view of the run host.
 *
 * When the harness document is up, it owns the chat: it runs the turn, appends the log, keeps the
 * queue. This file is the other half — it takes the host's snapshots and puts them into the stores
 * the panel's React tree already reads, so a component cannot tell which document is doing the work.
 *
 * That is the whole point of the seam: `conversationStore`, `runStore`, `contextStore` and the rest
 * keep their names and their shapes, because a surface should not have to know where a run lives
 * (`ARCHITECTURE.md` §5). What changes is *who fills them*.
 *
 * Nothing here writes chat data: a replica that wrote a log line would be the second writer the
 * whole design removes. The one record it does keep is which chat *this window* shows, which
 * belongs to the window rather than to any chat.
 */

import { askRun, runHostStatus, subscribeHostUpdates } from '../harness/channel'
import type { HostCommand, HostSnapshot } from '../harness/wire'
import type { HarnessReport, HarnessStatus } from '../browser/protocol'
import {
	conversationStore,
	contextStore,
	interruptedStore,
	queuePausedStore,
	rememberOpenChat,
	runLimitStore,
	runStore,
} from './chat'
import { bindPages, pagesStore } from './pages'
import { queueStore } from './queue'
import { bindHost, isAttached } from './host-link'
import { callBackground } from '../browser/client'
import { hasBackgroundWorker } from '../platform/chrome'

export { isAttached }

/** True once this document is a view of the host. */
export function attached(): boolean {
	return isAttached()
}

/**
 * Put one snapshot into the stores the panel reads.
 *
 * Each store is set only when it differs, because every `set` notifies every subscriber: a run
 * commits at ~20 frames a second and an unconditional write would re-render the transcript for
 * facts that did not move.
 */
export function applySnapshot(snapshot: HostSnapshot): void {
	setIfChanged(conversationStore, snapshot.conversation)
	// The one thing a view does write: which chat *this window* is showing. It is not chat data —
	// it is the window's own record — and without it a panel that loses its host forgets the chat
	// the user was reading, because the conversation it renders never came through `commit`.
	rememberOpenChat(snapshot.conversation.id)
	setIfChanged(runStore, snapshot.run)
	setIfChanged(contextStore, snapshot.context)
	setIfChanged(runLimitStore, snapshot.runLimit)
	setIfChanged(interruptedStore, snapshot.interrupted)
	if (queuePausedStore.get() !== snapshot.queuePaused) queuePausedStore.set(snapshot.queuePaused)
	if (!sameList(pagesStore.get(), snapshot.pages)) bindPages(snapshot.pages)
	if (!sameList(queueStore.get(), snapshot.queue)) queueStore.set(snapshot.queue)
}

/**
 * Compare by the one identity each store's value has.
 *
 * A store's value is replaced wholesale by the host, so reference equality would always say "new".
 * The conversation and the run are compared by the fields a render depends on; the pages and the
 * queue, which are arrays, by their ids.
 */
function setIfChanged<T>(store: { get(): T; set(value: T): void }, next: T): void {
	const current = store.get()
	if (current === next) return
	if (current && next && typeof current === 'object' && typeof next === 'object') {
		// A shallow field compare is enough for the shapes here and cheap enough for 20 frames a
		// second; the alternative is a deep equal over a whole transcript.
		const a = current as Record<string, unknown>
		const b = next as Record<string, unknown>
		const keys = Object.keys(b)
		if (keys.length === Object.keys(a).length && keys.every((key) => a[key] === b[key])) return
	}
	store.set(next)
}

function sameList<T extends { id: string }>(a: readonly T[], b: readonly T[]): boolean {
	if (a.length !== b.length) return false
	return a.every((entry, index) => entry === b[index] || entry.id === b[index]?.id)
}

/** The transport the actions in `chat.ts` use. */
async function send(command: HostCommand): Promise<HostSnapshot | null> {
	const snapshot = (await askRun(command)) as HostSnapshot | null
	if (snapshot) applySnapshot(snapshot)
	return snapshot
}

let stopFollowing: (() => void) | null = null

/**
 * Attach to the host, if there is one.
 *
 * Returns the host's report, or null when nobody answered — which is the web build, the dev
 * sandbox, and a browser where the harness could not start. In all three the panel keeps doing the
 * work itself, because a view with no host is a broken panel and no host is not a broken panel.
 */
export async function attachToHost(timeoutMs = 400): Promise<HarnessReport | null> {
	let report = await runHostStatus(timeoutMs)
	if (!report) {
		// No answer is not yet "no host". In an extension the worker knows whether a harness
		// document exists, and a document that exists but has not finished booting **will** own the
		// run — so a panel that raced it would take the log now and hand it back a moment later,
		// with two documents writing in between. Waiting is the only direction that cannot split
		// the log.
		const status = await harnessStatus()
		if (status?.running && status.report) report = status.report
		else if (status?.exists) report = await waitForHost()
	}
	// A host that answered but does not own the run is a page that booted, not a run host: pointing
	// this panel's view at it would leave nobody running the loop.
	if (!report?.ownsLog) return null
	bindHost(send)
	stopFollowing = subscribeHostUpdates((update) => applySnapshot(update.snapshot))
	// One snapshot up front, so the first paint is the host's state rather than a blank chat.
	const snapshot = (await askRun({ type: 'hello' })) as HostSnapshot | null
	if (snapshot) applySnapshot(snapshot)
	console.info(`[lbai] attached to the run host at ${report.href}`)
	return report
}

/** How long to wait for a harness document that exists but has not answered yet. */
const HOST_WAIT_MS = 5_000

/**
 * Ask the worker whether a harness document exists (and whether it has booted).
 *
 * Only an extension has a worker; everywhere else this answers `null` immediately, which is what
 * keeps the web build and the dev sandbox on the old, silent path. `harness.ensure` is idempotent,
 * so asking cannot create a second document.
 */
async function harnessStatus(): Promise<HarnessStatus | null> {
	if (!hasBackgroundWorker()) return null
	try {
		return (await callBackground({ type: 'harness.ensure' })) as HarnessStatus
	} catch (error) {
		console.debug('[lbai] could not ask the worker for the run host', error)
		return null
	}
}

/** Wait for a document that exists to finish booting, then answer with its report. */
async function waitForHost(): Promise<HarnessReport | null> {
	const deadline = Date.now() + HOST_WAIT_MS
	while (Date.now() < deadline) {
		await new Promise((done) => setTimeout(done, 100))
		const report = await runHostStatus(200)
		if (report) return report
	}
	console.debug('[lbai] the harness document exists but did not answer; this panel will run the loop')
	return null
}

/** Give the chat back to this document. Used when the panel becomes the writer again. */
export function detachFromHost(): void {
	stopFollowing?.()
	stopFollowing = null
	bindHost(null)
}
