import { runLineWindow } from '../../core/fs/shell/window'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'tail [-n N] [file ...]'

/**
 * `tail` — the end of a file.
 *
 * The other half of the offset read, and the one that answers "what did I just write" about a
 * transcript or a log. `-f` is refused with the usage line: following a file is the one thing a
 * read-only shell must not do, since there is nothing to wait for and no way to stop it.
 */
export const tail: CommandEntry = {
	usage: USAGE,
	summary: 'print the last lines of a file (default 10)',
	run: (argv, ctx) =>
		runLineWindow(argv, ctx, {
			command: 'tail',
			usage: USAGE,
			// `tail -n 0` prints nothing, as GNU does; `Array.slice(-0)` is the whole array.
			select: (lines, count) => (count === 0 ? [] : lines.slice(-count)),
		}),
}
