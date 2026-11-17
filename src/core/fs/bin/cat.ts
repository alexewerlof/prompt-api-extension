import { describeFsError } from '../errors'
import { parseArgs } from '../shell/args'
import { failure, joinParts, output, usageError, type OutputPart } from '../shell/output'
import type { CommandEntry } from '../shell/types'

const USAGE = 'cat file ...'

/**
 * `cat` — print one file or several, in order.
 *
 * With more than one file each is announced by a header, GNU's shape, so two files whose text
 * runs together cannot be mistaken for one. There is no stdin: the shell has none, and a `cat`
 * waiting on it would look like a hang rather than a mistake, so it says so in one line.
 */
export const cat: CommandEntry = {
	usage: USAGE,
	summary: 'print the contents of a file',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), {})
		if (!parsed.ok) return usageError('cat', parsed.error, USAGE)

		const operands = parsed.args.operands
		if (operands.length === 0) return failure('cat: no stdin in this shell; pass a file name')

		const parts: OutputPart[] = []
		let failed = false
		for (const operand of operands) {
			try {
				// A header only when several files were named: one file's content needs no label.
				parts.push({ header: operands.length > 1 ? operand : undefined, text: await ctx.fs.read(operand) })
			} catch (error) {
				parts.push({ text: describeFsError('cat', operand, error) })
				failed = true
			}
		}

		const text = joinParts(parts)
		return failed ? { text, status: 1 } : output(text)
	},
}
