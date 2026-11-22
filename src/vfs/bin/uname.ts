import { parseArgs } from '../../core/fs/shell/args'
import { output, usageError } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'uname [-a] [-s] [-r] [-m]'

/**
 * `uname` — what this system calls itself.
 *
 * A browser page has no kernel, so the honest answers are the app's own: its name, its version
 * from the manifest, and the platform the user agent names. `/proc/version` reports the same
 * three facts, which is why the words match — a model that reads one file and runs this command
 * must not get two answers.
 *
 * `-n` (nodename), `-v` (build), `-p` and `-i` (processor) are absent rather than invented: there
 * is no hostname and no CPU this page may see. An absent flag is a usage line, which is a step;
 * a plausible wrong answer would be permanent.
 */
export const uname: CommandEntry = {
	usage: USAGE,
	summary: 'print the system name, version and platform (-a for all three)',
	run: (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'asrm' })
		if (!parsed.ok) return usageError('uname', parsed.error, USAGE)

		const chosen = parsed.args.switches
		const all = chosen.has('a')
		const asked = chosen.has('s') || chosen.has('r') || chosen.has('m')
		// GNU prints the system name when given no flags at all.
		const names: string[] = []
		if (all || !asked || chosen.has('s')) names.push(ctx.env.KERNEL)
		if (all || chosen.has('r')) names.push(ctx.env.RELEASE)
		if (all || chosen.has('m')) names.push(ctx.env.MACHINE)

		return output(names.join(' '))
	},
}
