/**
 * The question a run is waiting on, and how long it may wait.
 *
 * A run stops for one reason at a time, and every stop is a question the user answers: a tool
 * wants approval, a page wants a site grant, a bound was reached, or the user pressed Stop with
 * prompts still queued. The panel draws each one as a box or a banner — but a question that lives
 * only in memory dies with the document that holds it, and the run it belongs to then looks like
 * a hang (`ARCHITECTURE.md` §6).
 *
 * So the question is a row (`RunRow.pause`), and this module is the one place that names the kinds
 * and words them. Three rules follow:
 *
 * - **A pause is a row, not a promise.** A panel renders it; with no panel open, reopening the
 *   chat shows the same question rather than an answer that silently stopped.
 * - **A pause has a deadline.** An approval or a grant nobody answers resolves as a denial with a
 *   sentence the model can act on, because a run parked for a day is indistinguishable from a hang.
 * - **The wording lives here.** A sentence the panel shows and a reason a tool returns are the same
 *   decision seen from two sides, so they are written once.
 */

import type { RunLimit } from './run-limit'

/**
 * Why a run is waiting, as one value.
 *
 * `run-limit` is the bound that stopped the loop: the model still wanted tools, and the user
 * decides whether to spend another budget. The other three are all "someone else has to act":
 * a tool needs a yes, a page needs a site grant, or the user stopped the loop with prompts queued.
 */
export type RunPause =
	| { kind: 'approval'; toolCallId: string; toolName: string }
	| { kind: 'site-access'; tabId: number; url: string }
	| { kind: 'run-limit'; limit: RunLimit }
	| { kind: 'queue' }

/**
 * A run whose host died, as the panel offers to pick it up.
 *
 * `pause` is what the run was waiting on when it stopped, when that is known: an approval or a
 * grant whose promise died with the document that held it. The question cannot be answered any
 * more, but naming it is what makes the offer make sense — "the answer stopped while it was
 * waiting for approval to run `search_web`" is a fact the user can act on, where "interrupted"
 * alone is not.
 */
export interface InterruptedRun {
	/** The answer the run was writing. */
	messageId: string
	pause?: RunPause
}

/**
 * How long a question may stand unanswered.
 *
 * Ten minutes: long enough for a user who walked away to come back, short enough that a run is
 * never parked overnight. The denial it produces names no user action, because there was none —
 * the model is told the request expired, which is something it can work with.
 */
export const RUN_PAUSE_TIMEOUT_MS = 10 * 60_000

/** What a tool is told when nobody answered its approval. */
export const APPROVAL_EXPIRED_REASON = 'No answer came to the approval request in time, so the tool was not run.'

/** Why a page was not added when nobody answered the site request. */
export const SITE_ACCESS_EXPIRED_REASON =
	'No answer came to the request for access to that site in time, so the page was not added.'

/**
 * The thing the run was waiting for, as a phrase that fits after "waiting for".
 *
 * `hostOf` is passed in because this layer knows nothing about URLs' shape as browsers use them,
 * exactly as `describePageAccess` takes it: the caller already has the helper.
 */
export function describeRunPause(pause: RunPause, hostOf: (url: string) => string): string {
	switch (pause.kind) {
		case 'approval':
			return `the approval to run “${pause.toolName}”`
		case 'site-access':
			return `access to ${hostOf(pause.url)}`
		case 'run-limit':
			return 'another step budget'
		case 'queue':
			return 'a queued prompt'
	}
}

/**
 * The sentence the panel shows for a run whose host died.
 *
 * It names what the run was waiting for when that is known, because that is the difference between
 * a question the user abandoned and a crash. Continue is the action in both cases: the answer is
 * re-run over the tool calls the transcript already carries, so nothing is repeated.
 */
export function describeInterruptedRun(run: InterruptedRun, hostOf: (url: string) => string): string {
	const tail = 'Continue to pick it up where it stopped.'
	if (!run.pause || run.pause.kind === 'run-limit' || run.pause.kind === 'queue') {
		return `The answer was interrupted before it finished. ${tail}`
	}
	return `The answer stopped while it was waiting for ${describeRunPause(run.pause, hostOf)}. ${tail}`
}
