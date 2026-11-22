/**
 * The two bounds on one run, as one decision.
 *
 * A local model can get stuck in a tool loop, so every run is bounded by a count of model calls
 * and by a wall clock that starts at the first token. Both are checked **between** steps, which
 * is all the SDK offers, so a continuation never starts from half a sentence.
 *
 * This is a small module on purpose. The rules in it are the kind that only show up in an e2e run
 * otherwise: a bound that is switched off must contribute **no condition at all** rather than a
 * condition that is always false, and when the clock is what fired, the offer must name the clock
 * rather than the step count that happened to be reached in the same step.
 */

import { isStepCount } from 'ai'
import type { StopCondition, ToolSet } from 'ai'
import { now } from '../core/util'
import type { RunClock, RunLimit } from '../core/run-limit'

export interface RunLimitsInput {
	/** The agent's cap already resolved against the user's setting (`agentSteps`). */
	maxToolSteps: number
	/** The configured wall-clock cap, in seconds. */
	maxRunSeconds: number
	stepLimitEnabled: boolean
	timeLimitEnabled: boolean
	clock: RunClock
}

export interface RunLimits {
	/** What `streamText` is given. Empty means no bound at all, which is the state Settings warns about. */
	stopConditions: StopCondition<ToolSet>[]
	/**
	 * The offer a run leaves behind when a bound stopped it, or null.
	 *
	 * `added` says whether this run wrote anything: a continuation that produced nothing must not
	 * re-offer the same banner for ever, because a button that never changes anything reads as
	 * broken. `timedOut` is the caller's own knowledge of which bound fired, for the case where the
	 * clock's condition was never reached (both bounds off, or a step cap that came first).
	 */
	offer(added: boolean, timedOut?: boolean): RunLimit | null
}

/** Build the bounds of one run, and the predicate that says which bound it was. */
export function createRunLimits(input: RunLimitsInput): RunLimits {
	const maxRunMs = input.timeLimitEnabled ? input.maxRunSeconds * 1000 : 0
	/** Set by the clock's own condition, so the offer names the bound that actually fired. */
	let timedOut = false
	const stopConditions: StopCondition<ToolSet>[] = []
	// Switching a bound off removes its condition rather than making it permissive: with both off
	// the array is empty, `streamText` gets no `stopWhen` at all, and only Stop ends a run.
	if (input.stepLimitEnabled) stopConditions.push(isStepCount(input.maxToolSteps))
	if (maxRunMs > 0) {
		stopConditions.push(() => {
			if (input.clock.elapsed(now()) < maxRunMs) return false
			timedOut = true
			return true
		})
	}
	return {
		stopConditions,
		offer(added, clockHit) {
			if (!added) return null
			// The clock is reported even when the step count was reached in the same step: "ran for
			// 1 min" is the fact that explains this particular stop.
			return clockHit || timedOut
				? { kind: 'time', seconds: input.maxRunSeconds }
				: { kind: 'steps', limit: input.maxToolSteps }
		},
	}
}
