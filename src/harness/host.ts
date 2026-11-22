/**
 * The run host: the one document that owns a chat while a panel is a view.
 *
 * Everything in `src/state/chat.ts` still does the work — the stores, the log, the queue, the run —
 * but in *this* document, because a chat has one writer and this document does not die when a
 * window closes (`ARCHITECTURE.md` §5). The panel sends a command and receives a snapshot; it never
 * writes.
 *
 * Two things make the seam small:
 *
 * - **The host owns nothing new.** It runs the same module the panel used to run, with `hostOwned`
 *   set so the claim (a per-window fact) is skipped: there is exactly one writer here, so there is
 *   nothing to claim against.
 * - **A snapshot is the whole truth.** Every command answers with one, and every store change
 *   pushes one, so a view can never assemble a transcript from one moment and a run state from
 *   another.
 */

import { publishHostUpdate, serveRunChannel } from './channel'
import type { HostCommand, HostSnapshot } from './wire'
import type { HarnessReport } from '../browser/protocol'
import {
	appendPage,
	clearRunError,
	compactNow,
	conversationStore,
	contextStore,
	continueRun,
	dismissInterrupted,
	flushPersistence,
	newChat,
	openConversation,
	queuePausedStore,
	refreshContext,
	regenerate,
	removeConversation,
	resumeQueue,
	runLimitStore,
	runStore,
	interruptedStore,
	setHostOwned,
	setModel,
	stopGeneration,
	submitPrompt,
	cancelRunLimit,
	ensureChatId,
} from '../state/chat'
import { pagesStore, removePage } from '../state/pages'
import { refreshOpenTabsRemotely } from '../state/browser'
import { queueStore } from '../state/queue'
import { initSettings } from '../state/settings'
import { initFilesystemState } from '../state/fs/bind'
import { initAgents } from '../state/agents'
import { initSkills } from '../state/skills'

/** How often a change is pushed. Matches the run's own commit throttle, so a view is never behind. */
const PUSH_MS = 50

let seq = 0
let lastPush = 0
let timer: ReturnType<typeof setTimeout> | null = null

/** The chat on screen plus everything a panel needs to draw it. */
function snapshot(): HostSnapshot {
	return {
		conversation: conversationStore.get(),
		run: runStore.get(),
		context: contextStore.get(),
		queuePaused: queuePausedStore.get(),
		runLimit: runLimitStore.get(),
		interrupted: interruptedStore.get(),
		pages: pagesStore.get(),
		queue: queueStore.get(),
		attached: true,
	}
}

/** Push the current state, throttled. One change per frame is all a view can use. */
function push(): void {
	const wait = PUSH_MS - (Date.now() - lastPush)
	if (wait > 0) {
		if (!timer) {
			timer = setTimeout(() => {
				timer = null
				push()
			}, wait)
		}
		return
	}
	lastPush = Date.now()
	seq += 1
	publishHostUpdate({ seq, snapshot: snapshot() })
}

/** Follow every store a view reads. */
function watchStores(): void {
	for (const store of [
		conversationStore,
		runStore,
		contextStore,
		runLimitStore,
		interruptedStore,
		pagesStore,
		queueStore,
		queuePausedStore,
	]) {
		store.subscribe(() => push())
	}
}

/**
 * Run one command, and answer with the state afterwards.
 *
 * The answer is always a snapshot rather than a command-specific value: a caller that asked
 * "open this chat" needs the chat, and one that asked "stop" needs to know the run ended — both
 * are in the snapshot, and neither needs a second round trip.
 */
/**
 * The commands that start, or continue, a turn.
 *
 * `/proc/tabs` is read by the model during a run, so this is the moment the list has to be
 * current — refreshing on a timer would keep a wakeful document asking the worker for a listing
 * nobody is reading. `submit`, `continue` and `regenerate` are every way a run can begin.
 */
const RUN_STARTING: ReadonlySet<HostCommand['type']> = new Set(['submit', 'continue', 'regenerate'])

async function handle(command: HostCommand | { type: 'ping' }): Promise<unknown> {
	if (command.type === 'ping') return report
	if (RUN_STARTING.has(command.type)) {
		// Awaited before the turn starts, because the first tool call may be `ls /proc/tabs`: the
		// document has no `tabs` API, so this is the only way that listing is ever non-empty.
		await refreshOpenTabsRemotely()
	}
	switch (command.type) {
		case 'hello':
		case 'snapshot':
			break
		case 'open':
			if (command.id === null) await newChat()
			else await openConversation(command.id)
			break
		case 'submit':
			await submitPrompt(command.text, command.promptTemplateId)
			break
		case 'stop':
			stopGeneration()
			break
		case 'resumeQueue':
			resumeQueue()
			break
		case 'regenerate':
			await regenerate()
			break
		case 'continue':
			await continueRun()
			break
		case 'compact':
			await compactNow()
			break
		case 'cancelRunLimit':
			cancelRunLimit()
			break
		case 'clearRunError':
			clearRunError()
			break
		case 'dismissInterrupted':
			dismissInterrupted()
			break
		case 'setModel':
			setModel(command.ref)
			break
		case 'appendPage':
			await appendPage(command.page)
			break
		case 'removePage':
			await removePage(command.page)
			break
		case 'removeConversation':
			await removeConversation(command.id)
			break
		case 'flush':
			await flushPersistence()
			break
	}
	push()
	return snapshot()
}

let report: HarnessReport | null = null

/**
 * Become the run host.
 *
 * Boot is the same dependency order the panel used to run, minus the parts that are the panel's
 * (appearance, tab tracking, the toolbar). `setHostOwned` is the one behavioural switch: the claim
 * is a per-window fact and there is one writer here, so there is nothing to claim.
 */
export async function startHost(ready: () => HarnessReport): Promise<() => void> {
	setHostOwned()
	// Settings first, then the tree and the catalogues: the same dependency order the panel boots.
	// A host that answered before this finished would answer with defaults.
	await initSettings()
	// **`initFilesystemState`, not `initFilesystem`.** The difference is the whole of `/proc/tabs`
	// and of the shell's working directory: the stateful boot reconciles one directory per chat and
	// subscribes the tree to the open chat, so `defaultCwd()` answers `/var/chats/7` instead of
	// `/tmp`. A host that ran a command in `/tmp` made every `File:` line in every page block
	// unopenable — the one path the model is told to read.
	await initFilesystemState()
	await initAgents()
	await initSkills()
	// The host's own chat gets its number here, exactly as the panel's did at boot: a chat with no
	// id has no directory, and the shell's working directory is that name.
	await ensureChatId()
	// `/proc/tabs` once before anything runs, so a panel that opens on a restored chat can answer
	// "which pages are open" without waiting for a turn.
	await refreshOpenTabsRemotely()
	refreshContext()
	watchStores()
	const stop = serveRunChannel(handle)
	// Serving is when this document becomes the run host, so the fact is set before the report
	// that carries it is captured — otherwise `ping` answers "ready" without "owns", and a panel
	// reads that as a page that merely booted.
	owning = true
	report = ready()
	console.info('[lbai] run host owns the log')
	return stop
}

/** Whether this document has taken the run. Set by `startHost`, read by its report. */
let owning = false

/** True once `startHost` is serving: the fact `HarnessReport.ownsLog` carries. */
export function isOwning(): boolean {
	return owning
}

/** The current snapshot, for the boot handshake. */
export function hostSnapshot(): HostSnapshot {
	return snapshot()
}
