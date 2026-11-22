import { describe, expect, it } from 'vitest'
import type { ContextSettings } from './types'
import {
	MAX_RUN_SECONDS,
	MIN_RUN_SECONDS,
	RUN_LIMIT_WARNING,
	createRunClock,
	describeRunLimitWarning,
	formatRunLimitSeconds,
} from './run-limit'

describe('formatRunLimitSeconds', () => {
	it('reads seconds while the cap is under a minute', () => {
		expect(formatRunLimitSeconds(10)).toBe('10 s')
		expect(formatRunLimitSeconds(45)).toBe('45 s')
	})

	it('reads a whole minute without a remainder', () => {
		expect(formatRunLimitSeconds(60)).toBe('1 min')
		expect(formatRunLimitSeconds(MAX_RUN_SECONDS)).toBe('10 min')
	})

	it('keeps the remainder beside the minutes', () => {
		expect(formatRunLimitSeconds(90)).toBe('1 min 30 s')
		expect(formatRunLimitSeconds(125)).toBe('2 min 5 s')
	})

	it('labels both ends of the range', () => {
		expect(formatRunLimitSeconds(MIN_RUN_SECONDS)).toBe('10 s')
		expect(formatRunLimitSeconds(MAX_RUN_SECONDS)).toBe('10 min')
	})
})

describe('describeRunLimitWarning', () => {
	const bounds = (stepLimitEnabled: boolean, timeLimitEnabled: boolean): ContextSettings => ({
		compactionThreshold: 0.75,
		keepRecentTurns: 4,
		outputReserveRatio: 0.2,
		maxToolSteps: 6,
		stepLimitEnabled,
		timeLimitEnabled,
		maxRunSeconds: 60,
	})

	it('says nothing while both bounds are enforced', () => {
		expect(describeRunLimitWarning(bounds(true, true))).toBeNull()
	})

	it('names the step limit when only it was switched off', () => {
		expect(describeRunLimitWarning(bounds(false, true))).toBe(RUN_LIMIT_WARNING.steps)
	})

	it('names the time limit when only it was switched off', () => {
		expect(describeRunLimitWarning(bounds(true, false))).toBe(RUN_LIMIT_WARNING.time)
	})

	it('warns about hours and wasted electricity when nothing bounds the run', () => {
		const warning = describeRunLimitWarning(bounds(false, false))
		expect(warning).toBe(RUN_LIMIT_WARNING.both)
		// The copy has to say what actually happens, not "reduce safety".
		expect(warning).toMatch(/hours/)
		expect(warning).toMatch(/electricity/)
	})
})

describe('createRunClock', () => {
	it('does not count before the first token', () => {
		const clock = createRunClock()
		expect(clock.started()).toBe(false)
		// A request that has been processing a prompt for ten seconds is not agent work yet.
		expect(clock.elapsed(10_000)).toBe(0)
	})

	it('starts once, and only from the first token', () => {
		const clock = createRunClock()
		clock.start(5_000)
		clock.start(6_000)
		expect(clock.started()).toBe(true)
		expect(clock.elapsed(9_000)).toBe(4_000)
	})

	it('ignores a pause before the first token', () => {
		const clock = createRunClock()
		clock.pause(1_000)
		clock.resume(2_000)
		clock.start(3_000)
		expect(clock.elapsed(5_000)).toBe(2_000)
	})

	it('removes every approval wait from the elapsed time', () => {
		const clock = createRunClock()
		clock.start(0)
		clock.pause(1_000)
		// While the question is on screen the clock is frozen, however long the user takes.
		expect(clock.elapsed(3_000)).toBe(1_000)
		clock.resume(3_000)
		expect(clock.elapsed(4_000)).toBe(2_000)
		clock.pause(4_500)
		clock.resume(10_000)
		expect(clock.elapsed(11_000)).toBe(3_500)
	})

	it('treats a doubled resume as one pause', () => {
		const clock = createRunClock()
		clock.start(0)
		clock.pause(1_000)
		clock.resume(2_000)
		clock.resume(5_000)
		expect(clock.elapsed(6_000)).toBe(5_000)
	})

	it('never reports negative time', () => {
		const clock = createRunClock()
		clock.start(5_000)
		expect(clock.elapsed(4_000)).toBe(0)
	})
})
