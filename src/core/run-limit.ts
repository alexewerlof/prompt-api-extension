/**
 * The two bounds on one run, and the clock behind the time bound.
 *
 * A small local model can get stuck in a tool loop: it reads a section, misreads the answer,
 * and asks for the same thing again. Nothing in the model ends that loop, so the harness
 * bounds it — by how many steps it may take, and by how long it may work. Either bound stops
 * the loop at a step boundary and hands the user the same choice: spend another budget, or
 * leave the answer as it stopped.
 *
 * The step bound is a count of model calls. The time bound is wall clock **from the first
 * token**, because everything before that is the server loading a model or processing the
 * prompt, not the agent working — and stopping a run for a download it never asked for is
 * unfair to a turn that did nothing wrong. Waiting on the user's approval is not the model's
 * work either, so the clock pauses there too (see `createRunClock`).
 */

import type { ContextSettings } from './types'

/** Bounds of the time cap, in seconds, and the value a fresh install starts on. */
export const MIN_RUN_SECONDS = 10
export const MAX_RUN_SECONDS = 600
export const DEFAULT_RUN_SECONDS = 60

/**
 * Why a run stopped short of its natural end.
 *
 * Both cases are the same question to the user, so one store holds them and one banner asks;
 * the union only decides which sentence names the bound that was reached.
 */
export type RunLimit = { kind: 'steps'; limit: number } | { kind: 'time'; seconds: number }

/**
 * The warning shown beside the switches when a bound is turned off.
 *
 * It is deliberately not dismissible in the store: the sentence is a fact about the current
 * settings, so it goes away when the setting does. The copy names what actually happens —
 * hours, electricity, no useful work — because "reduce safety" is a phrase nobody weighs.
 */
export const RUN_LIMIT_WARNING = {
	steps: 'With the step limit off, a model that keeps calling tools has nothing to stop it. Small models can get stuck in a loop for hours, spending electricity on no real work — leave it on unless you are watching the run.',
	time: 'With the time limit off, a slow loop has no deadline. Small models can get stuck in a loop for hours, spending electricity on no real work — leave it on unless you are watching the run.',
	both: 'Both limits are off, so nothing stops a model that gets stuck in a loop: it can run for hours and spend electricity on no real work. Turn one back on unless you are watching the run.',
} as const

/** The sentence for the current switches, or `null` when both bounds are on. */
export function describeRunLimitWarning(
	context: Pick<ContextSettings, 'stepLimitEnabled' | 'timeLimitEnabled'>,
): string | null {
	if (context.stepLimitEnabled && context.timeLimitEnabled) return null
	if (context.stepLimitEnabled) return RUN_LIMIT_WARNING.time
	if (context.timeLimitEnabled) return RUN_LIMIT_WARNING.steps
	return RUN_LIMIT_WARNING.both
}

/**
 * A duration as the range's own label: `45 s`, `1 min`, `1 min 30 s`, `10 min`.
 *
 * Seconds up to the first minute because the low end of the range is the interesting one: a
 * ten-second cap is a test, and `0.2 min` would hide that.
 */
export function formatRunLimitSeconds(seconds: number): string {
	if (seconds < 60) return `${seconds} s`
	const minutes = Math.floor(seconds / 60)
	const rest = seconds % 60
	return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`
}

/**
 * The time bound's clock.
 *
 * It starts at the first output token and never before: prompt processing, model loading and a
 * download are the server's time, not the agent's, and a cap that counted them would stop a
 * run that had barely begun. `pause`/`resume` bracket an approval prompt for the same reason —
 * the model is waiting on the user, and a slow answer must not read as a stuck agent.
 *
 * `start` is idempotent so any of the first streamed events can call it, and a pause before the
 * first token is ignored (there is nothing to pause yet).
 */
export interface RunClock {
	/** Begin counting at `at`. Ignored once the clock has started. */
	start(at: number): void
	/** Stop counting at `at`: the run is waiting on the user. */
	pause(at: number): void
	/** Count again from `at`. Ignored when the clock was not paused. */
	resume(at: number): void
	/** Whether the first token has arrived. */
	started(): boolean
	/** Milliseconds of work since the first token, with every pause removed. Zero before then. */
	elapsed(at: number): number
}

export function createRunClock(): RunClock {
	let startedAt: number | null = null
	let pausedAt: number | null = null
	/** Total time the clock spent paused, so a run that asked twice is not counted twice. */
	let pausedMs = 0
	return {
		start(at) {
			if (startedAt !== null) return
			startedAt = at
		},
		pause(at) {
			if (startedAt === null || pausedAt !== null) return
			pausedAt = at
		},
		resume(at) {
			if (pausedAt === null) return
			pausedMs += Math.max(0, at - pausedAt)
			pausedAt = null
		},
		started: () => startedAt !== null,
		elapsed(at) {
			if (startedAt === null) return 0
			// While paused the clock is frozen at the moment of the pause, so time the user spends
			// deciding does not accumulate against the run.
			const until = pausedAt ?? at
			return Math.max(0, until - startedAt - pausedMs)
		},
	}
}
