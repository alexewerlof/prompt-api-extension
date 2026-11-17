import { describeFsError } from '../errors'
import { parseArgs } from '../shell/args'
import { countWords, splitLines } from '../shell/lines'
import { failure, output, usageError } from '../shell/output'
import type { CommandEntry } from '../shell/types'

const USAGE = 'wc [-l] [-w] [-c] file ...'

/** One row of the report: the counts in column order, and what they belong to. */
interface Row {
	counts: number[]
	name: string
}

/**
 * `wc` — how big a file is, before a model decides how to read it.
 *
 * `head` needs a number and `cat` risks a clip, so the one question that comes first is "how much
 * is there". `-c` counts characters rather than bytes: the store holds text, and a byte count of
 * UTF-16 would be a number about neither the file nor the prompt.
 */
export const wc: CommandEntry = {
	usage: USAGE,
	summary: 'count lines, words and characters in a file',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'lwc' })
		if (!parsed.ok) return usageError('wc', parsed.error, USAGE)

		const selected = parsed.args.switches
		const wanted = {
			lines: selected.size === 0 || selected.has('l'),
			words: selected.size === 0 || selected.has('w'),
			chars: selected.size === 0 || selected.has('c'),
		}

		const operands = parsed.args.operands
		if (operands.length === 0) return failure('wc: no stdin in this shell; pass a file name')

		const rows: Row[] = []
		const errors: string[] = []
		for (const operand of operands) {
			try {
				const text = await ctx.fs.read(operand)
				const counts: number[] = []
				if (wanted.lines) counts.push(splitLines(text).length)
				if (wanted.words) counts.push(countWords(text))
				if (wanted.chars) counts.push(text.length)
				rows.push({ counts, name: operand })
			} catch (error) {
				errors.push(describeFsError('wc', operand, error))
			}
		}

		// GNU prints a total only when several files were counted. Columns are aligned over
		// every row, the total included, so the numbers line up the way `wc` prints them.
		const first = rows[0]
		if (first && rows.length > 1) {
			const totals = first.counts.map((_, index) => rows.reduce((sum, row) => sum + (row.counts[index] ?? 0), 0))
			rows.push({ counts: totals, name: 'total' })
		}

		const widths = first
			? first.counts.map((_, index) => Math.max(...rows.map((row) => String(row.counts[index] ?? 0).length)))
			: []
		const report = rows.map(
			(row) =>
				`${row.counts.map((count, index) => String(count).padStart(widths[index] ?? 1)).join(' ')} ${row.name}`,
		)

		const text = [...report, ...errors].join('\n')
		return errors.length > 0 ? { text, status: 1 } : output(text)
	},
}
