import { parseArgs } from '../../core/fs/shell/args'
import { inputError, readInputs } from '../../core/fs/shell/input'
import { countWords, splitLines } from '../../core/fs/shell/lines'
import { joinParts, streamed, usageError } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'wc [-l] [-w] [-c] [file ...]'

/** One row of the report: the counts in column order, and what they belong to. */
interface Row {
	counts: number[]
	/** Empty for the pipe, as GNU prints it: there is no name to report. */
	name: string
}

/**
 * `wc` — how big a file is, before a model decides how to read it.
 *
 * `head` needs a number and `cat` risks a clip, so the one question that comes first is "how much
 * is there". `-c` counts characters rather than bytes: the store holds text, and a byte count of
 * UTF-16 would be a number about neither the file nor the prompt.
 *
 * On a pipe it prints the counts alone, with no name and no total, which is what makes
 * `grep pricing notes.md | wc -l` answer with one number — the idiom a model reaches for when
 * "how many" is the question and the matches themselves are not.
 */
export const wc: CommandEntry = {
	usage: USAGE,
	summary: 'count lines, words and characters in a file, or in the pipe above it',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'lwc' })
		if (!parsed.ok) return usageError('wc', parsed.error, USAGE)

		const selected = parsed.args.switches
		const wanted = {
			lines: selected.size === 0 || selected.has('l'),
			words: selected.size === 0 || selected.has('w'),
			chars: selected.size === 0 || selected.has('c'),
		}

		const input = await readInputs('wc', parsed.args.operands, ctx)
		if (!input.ok) return { text: input.text, status: 1 }

		const rows: Row[] = []
		const notes: string[] = []
		for (const entry of input.entries) {
			if (entry.kind === 'error') {
				notes.push(inputError('wc', entry))
				continue
			}
			const text = entry.input.text
			const counts: number[] = []
			if (wanted.lines) counts.push(splitLines(text).length)
			if (wanted.words) counts.push(countWords(text))
			if (wanted.chars) counts.push(text.length)
			rows.push({ counts, name: entry.input.from === 'stdin' ? '' : entry.input.name })
		}

		// GNU prints a total only when several inputs were counted. Columns are aligned over
		// every row, the total included, so the numbers line up the way `wc` prints them.
		const first = rows[0]
		if (first && rows.length > 1) {
			const totals = first.counts.map((_, index) => rows.reduce((sum, row) => sum + (row.counts[index] ?? 0), 0))
			rows.push({ counts: totals, name: 'total' })
		}

		const widths = first
			? first.counts.map((_, index) => Math.max(...rows.map((row) => String(row.counts[index] ?? 0).length)))
			: []
		const report = rows.map((row) => {
			const numbers = row.counts.map((count, index) => String(count).padStart(widths[index] ?? 1)).join(' ')
			return row.name === '' ? numbers : `${numbers} ${row.name}`
		})

		return streamed(joinParts([...report, ...notes].map((text) => ({ text }))), {
			// The counts are the data; an unreadable path is a note, so the pipe receives numbers.
			stdout: joinParts(report.map((text) => ({ text }))),
			notes,
			status: notes.length > 0 ? 1 : 0,
		})
	},
}
