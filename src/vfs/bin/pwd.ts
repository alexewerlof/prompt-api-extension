import type { CommandEntry } from '../../core/fs/shell/types'
import { output, usageError } from '../../core/fs/shell/output'

const USAGE = 'pwd'

/**
 * `pwd` — the working directory.
 *
 * There is no `cd`, so this never changes; it is still the first thing a model reaches for, and
 * answering it costs one line. The runner's echo line names the same directory, but the answer
 * belongs in the output: a model that reads only the output should not have to infer it.
 */
export const pwd: CommandEntry = {
	usage: USAGE,
	summary: 'print the working directory',
	run: (argv, ctx) => {
		if (argv.length > 1) return usageError('pwd', 'takes no arguments', USAGE)
		return output(ctx.cwd)
	},
}
