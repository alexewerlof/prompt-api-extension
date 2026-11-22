import { output, usageError } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'whoami'

/**
 * `whoami` — the account commands run as.
 *
 * One word, as GNU prints it, because that is what a model and a script both expect to read. The
 * answer is always `lm`: the panel's own shell runs as the model so that what a terminal shows is
 * what the model sees, and `/etc/passwd` is where that name is explained.
 */
export const whoami: CommandEntry = {
	usage: USAGE,
	summary: 'print the account you are running as',
	run: (argv, ctx) => {
		if (argv.length > 1) return usageError('whoami', 'takes no arguments', USAGE)
		return output(ctx.env.USER)
	},
}
