import { describeFsError } from '../errors'
import { renderListing, renderStat } from '../listing'
import { parseArgs } from '../shell/args'
import { output, usageError } from '../shell/output'
import type { CommandEntry } from '../shell/types'

const USAGE = 'ls [-l] [path ...]'

/**
 * `ls` — the directory listing, exactly as GNU prints it into a pipe.
 *
 * Nothing is appended to a name: no trailing `/`, no `->`, no `-F`. A directory is recognised by
 * the `d` in the mode column of `ls -l`, which is the form that also answers "may I write here" —
 * the reason the tree exists at all. One name per line is GNU's output when it is not writing to
 * a terminal, so `ls` and `ls | ...` would agree, and this shell is always the pipe case.
 */
export const ls: CommandEntry = {
	usage: USAGE,
	summary: 'list a directory; -l shows the mode, owner, size and date',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'l' })
		if (!parsed.ok) return usageError('ls', parsed.error, USAGE)

		const long = parsed.args.switches.has('l')
		const operands = parsed.args.operands.length > 0 ? parsed.args.operands : ['.']
		const parts: string[] = []
		let failed = false

		for (const operand of operands) {
			let stat
			try {
				stat = await ctx.fs.stat(operand)
			} catch (error) {
				parts.push(describeFsError('ls', operand, error))
				failed = true
				continue
			}

			if (stat.type !== 'dir') {
				// A file operand prints the name as given; `-l` is how one file is stat'ed.
				parts.push(long ? renderStat({ ...stat, name: operand }) : operand)
				continue
			}

			try {
				const entries = await ctx.fs.list(operand)
				const listing = long ? renderListing(entries) : entries.map((entry) => entry.name).join('\n')
				// A header is how GNU separates several operands, and without it two directories
				// read as one listing. A single operand needs no header, and an empty directory
				// gets nothing after its header rather than a dangling newline.
				parts.push(operands.length > 1 ? `${operand}:${listing === '' ? '' : `\n${listing}`}` : listing)
			} catch (error) {
				parts.push(describeFsError('ls', operand, error))
				failed = true
			}
		}

		// An empty directory contributes nothing, as GNU prints nothing for it. Blocks are
		// separated by a blank line so two listings (or a failure and a listing) cannot merge.
		const text = parts.filter((part) => part !== '').join('\n\n')
		return failed ? { text, status: 1 } : output(text)
	},
}
