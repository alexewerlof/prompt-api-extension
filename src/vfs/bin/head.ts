import { runLineWindow } from '../../core/fs/shell/window'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'head [-n N] [file ...]'

/**
 * `head` — the top of a file, which is how a model asks "what is in this?".
 *
 * `head -n 400 pages/example.com/pricing.md` is three words of syntax nobody gets wrong, and it is also how a model
 * checks a file's size before reading it.
 */
export const head: CommandEntry = {
	usage: USAGE,
	summary: 'print the first lines of a file',
	run: (argv, ctx) =>
		runLineWindow(argv, ctx, {
			command: 'head',
			usage: USAGE,
			select: (lines, count) => lines.slice(0, count),
		}),
}
