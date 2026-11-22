/**
 * The words the panel and the run host say to each other.
 *
 * Kept free of any store, so both documents can import it: the harness (which owns the chat) and
 * the panel (which shows it). A type here is a fact both sides must agree on, which is why the
 * snapshot is one object rather than six messages — a view that applied five of six would render a
 * conversation with another turn's run state.
 *
 * `ARCHITECTURE.md` §5 is the reasoning: the log has one writer, and it is the document that does
 * not die when a window closes. Everything below follows from that — the panel stops writing and
 * starts *asking*.
 */

import type { RunLimit } from '../core/run-limit'
import type { InterruptedRun } from '../core/run-pause'
import type { Conversation, ModelRef, PageSnapshot, PromptTab, QueuedPrompt } from '../core/types'
import type { ContextSnapshot, RunState } from './ports'

/**
 * Everything a panel needs in order to render one chat.
 *
 * One object, not a stream of fragments: the parts are read together (a transcript with the wrong
 * run state is a lie), and a fresh view gets all of it in one message.
 */
export interface HostSnapshot {
	/** The chat on screen, as the host has folded it. */
	conversation: Conversation
	/** The run in flight, or the last one's figures. */
	run: RunState
	/** The context meter for the next request. */
	context: ContextSnapshot
	/** Whether the queue is parked (a Stop, or a restore). */
	queuePaused: boolean
	/** A bound that stopped the answer and is waiting for the user. */
	runLimit: RunLimit | null
	/** An answer cut off by a host that died, or by a hand-over. */
	interrupted: InterruptedRun | null
	/** The chat's pages, in the order they were added. */
	pages: PageSnapshot[]
	/** Prompts waiting behind the run. */
	queue: QueuedPrompt[]
	/** True while a run is writing, so the view can tell "idle" from "not yet asked". */
	attached: boolean
}

/**
 * What the panel may ask of the host.
 *
 * Every one of these used to be a function in `src/state/chat.ts` that wrote to the log. They are
 * commands now, and the names are kept where they can be so a reader can find the old behaviour.
 */
export type HostCommand =
	| { type: 'hello' }
	| { type: 'snapshot' }
	/**
	 * Show this chat, or open a fresh one when `id` is null.
	 *
	 * The panel still owns *which* chat it is looking at (that is per window, and it is written to
	 * `ui.state`); the host owns the chat itself.
	 */
	| { type: 'open'; id: string | null }
	| {
			type: 'submit'
			text: string
			promptTemplateId?: string
			tab?: PromptTab
			agent?: string | null
			skills?: string[]
	  }
	| { type: 'stop' }
	| { type: 'resumeQueue' }
	| { type: 'regenerate' }
	| { type: 'continue' }
	| { type: 'compact' }
	| { type: 'cancelRunLimit' }
	| { type: 'clearRunError' }
	| { type: 'dismissInterrupted' }
	| { type: 'setModel'; ref: ModelRef }
	| { type: 'appendPage'; page: PageSnapshot }
	| { type: 'removePage'; page: PageSnapshot }
	| { type: 'removeConversation'; id: string }
	| { type: 'flush' }

/**
 * The answer to one command.
 *
 * `value` is deliberately `unknown`: each command's result is its own shape, and a receiver that
 * needed the union would have to switch twice. The one result any caller reads is the snapshot,
 * and every command returns a fresh one so a caller never has to ask twice.
 */
export type HostReply = { ok: true; value: HostSnapshot | null } | { ok: false; error: string }

/** A push from the host: the view is out of date. */
export interface HostUpdate {
	/** The whole snapshot, or just the chat when only the transcript moved. */
	snapshot: HostSnapshot
	/** Monotonic, so a view that receives two in a row can tell which is newer. */
	seq: number
}
