import { describeClock, type ClockSnapshot } from '../../core/clock'
import { output, usageError } from '../../core/fs/shell/output'
import { parseArgs } from '../../core/fs/shell/args'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'date [-u]'

const pad = (value: number) => String(value).padStart(2, '0')

function dstWords(state: ClockSnapshot['dst']): string {
	if (state === 'none') return 'DST not observed'
	return state === 'active' ? 'DST active' : 'DST inactive'
}

/**
 * `date` — three lines, because a clock answer is three facts.
 *
 * The same snapshot `describeClock` builds, in the shell's vocabulary: the machine fields stay
 * Gregorian and ASCII so the model can do arithmetic, and the `user` line says how the user reads
 * the same instant.
 */
export const date: CommandEntry = {
	usage: USAGE,
	summary: 'print the date, time, time zone and ISO week',
	run: (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'u' })
		if (!parsed.ok) return usageError('date', parsed.error, USAGE)
		// `+%Y-%m-%d` is the one form of `date` a model writes by reflex. There is no formatter
		// here, so it says so instead of printing today's date as if the format had been ignored.
		const [operand] = parsed.args.operands
		if (operand !== undefined) {
			return usageError('date', `format strings are not supported: '${operand}'`, USAGE)
		}

		let clock: ClockSnapshot
		try {
			clock = describeClock(ctx.now, ctx.env.TZ, ctx.env.LANG)
		} catch {
			// An unparseable zone is the environment's problem, not the model's: report local time.
			clock = describeClock(ctx.now)
		}

		if (parsed.args.switches.has('u')) {
			return output(`utc    ${clock.utc}\nepoch  ${clock.epochSeconds}`)
		}

		return output(
			[
				`local  ${clock.local}  ${clock.timeZone}  (${clock.weekday}, ${dstWords(clock.dst)})`,
				`utc    ${clock.utc}  epoch ${clock.epochSeconds}  ISO week ${clock.isoWeekYear}-W${pad(clock.isoWeek)}`,
				`user   ${clock.human}`,
			].join('\n'),
		)
	},
}
