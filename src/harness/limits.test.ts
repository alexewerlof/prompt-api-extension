import { describe, expect, it } from 'vitest'
import { createRunClock } from '../core/run-limit'
import { createRunLimits } from './limits'

/**
 * The two bounds on a run.
 *
 * The rules worth testing are the ones a user sees as a wrong sentence or a run that never ends:
 * a switched-off bound must contribute nothing, the offer must name the bound that actually
 * fired, and a continuation that produced nothing must not re-offer.
 */

function limits(options: Partial<Parameters<typeof createRunLimits>[0]> = {}) {
	const clock = createRunClock()
	return {
		clock,
		build: createRunLimits({
			maxToolSteps: 4,
			maxRunSeconds: 60,
			stepLimitEnabled: true,
			timeLimitEnabled: true,
			clock,
			...options,
		}),
	}
}

describe('the run bounds', () => {
	it('bounds a run by both steps and time by default', () => {
		const { build } = limits()
		expect(build.stopConditions).toHaveLength(2)
	})

	it('contributes no condition at all for a bound that is switched off', () => {
		// An always-false condition and no condition behave the same for the SDK, but only one of
		// them is honest: `stopConditions.length` is what the caller logs and what Settings explains.
		expect(limits({ stepLimitEnabled: false }).build.stopConditions).toHaveLength(1)
		expect(limits({ timeLimitEnabled: false }).build.stopConditions).toHaveLength(1)
		expect(limits({ stepLimitEnabled: false, timeLimitEnabled: false }).build.stopConditions).toEqual([])
	})

	it('names the step cap when the count is what ran out', () => {
		const { build } = limits()
		expect(build.offer(true)).toEqual({ kind: 'steps', limit: 4 })
	})

	it('names the clock when the clock is what ran out', () => {
		const { build, clock } = limits({ maxRunSeconds: 30 })
		// Make the clock report more than its cap, then let the condition run.
		clock.start(0)
		expect(build.offer(true, true)).toEqual({ kind: 'time', seconds: 30 })
	})

	it('does not offer anything when the run wrote nothing', () => {
		// A continuation that added nothing would re-offer the same banner for ever, which reads as
		// a button that does not work. The caller reports the failure instead.
		expect(limits().build.offer(false)).toBeNull()
		expect(limits().build.offer(false, true)).toBeNull()
	})

	it('counts time only from the first token, and not while waiting on the user', () => {
		// The condition reads the clock, so the clock's own rules are what make the bound fair.
		const clock = createRunClock()
		expect(clock.elapsed(5_000)).toBe(0)
		clock.start(1_000)
		clock.pause(2_000)
		expect(clock.elapsed(90_000)).toBe(1_000)
		clock.resume(90_000)
		expect(clock.elapsed(90_500)).toBe(1_500)
	})
})
