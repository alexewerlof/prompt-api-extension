import { describeFsError } from '../../core/fs/errors'
import { parseArgs } from '../../core/fs/shell/args'
import { readInputs } from '../../core/fs/shell/input'
import { joinLines, splitLines } from '../../core/fs/shell/lines'
import { joinParts, streamed, usageError } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'uniq [-c] [path ...]'

/**
 * `uniq` — adjacent duplicates, once, and optionally counted.
 *
 * Adjacent is the whole point: `uniq` is the second half of `sort | uniq -c`, GNU's idiom for
 * "how many of each", and a model that writes it expects the counts of the *sorted* run next to
 * the runs. Do not helpfully sort here — `sort` is one stage up, and a `uniq` that reordered its
 * input would make `uniq` alone mean something no one asked for.
 *
 * `-c` pads the counts to the widest one, the way `wc` pads its columns, so a list of counts lines
 * up and can be read at a glance. GNU pads to a fixed width instead; two commands in one shell
 * aligning differently would be the sort of difference a model copies wrong.
 */
export const uniq: CommandEntry = {
	usage: USAGE,
	summary: 'drop adjacent duplicate lines; -c counts each run',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'c' })
		if (!parsed.ok) return usageError('uniq', parsed.error, USAGE)

		const input = await readInputs('uniq', parsed.args.operands, ctx)
		if (!input.ok) return { text: input.text, status: 1 }

		const notes: string[] = []
		const lines: string[] = []
		for (const entry of input.entries) {
			if (entry.kind === 'error') {
				notes.push(describeFsError('uniq', entry.name, entry.error))
				continue
			}
			lines.push(...splitLines(entry.input.text))
		}

		const runs: Array<{ line: string; count: number }> = []
		for (const line of lines) {
			const last = runs[runs.length - 1]
			if (last && last.line === line) last.count += 1
			else runs.push({ line, count: 1 })
		}

		const counted = parsed.args.switches.has('c')
		const width = Math.max(1, ...runs.map((run) => String(run.count).length))
		const body = joinLines(
			runs.map((run) => (counted ? `${String(run.count).padStart(width)} ${run.line}` : run.line)),
		)

		return streamed(joinParts([body, ...notes].map((text) => ({ text }))), {
			stdout: body,
			notes,
			status: notes.length > 0 ? 1 : 0,
		})
	},
}
