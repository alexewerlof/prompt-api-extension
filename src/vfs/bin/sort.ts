import { describeFsError } from '../../core/fs/errors'
import { parseArgs } from '../../core/fs/shell/args'
import { readInputs } from '../../core/fs/shell/input'
import { joinLines, splitLines } from '../../core/fs/shell/lines'
import { joinParts, streamed, usageError } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'sort [-n] [-r] [-u] [path ...]'

/**
 * `sort` — order lines, which is what a pipe needs before it can count or compare.
 *
 * Three of GNU's options, because three are what a model reaches for after a `grep`:
 * `-n` compares numbers instead of text, `-r` reverses, `-u` drops duplicates. `-k`, `-t`, `-h`
 * and the rest are absent: each is a parser branch and a line of description for a shape this
 * tree does not produce.
 *
 * **No locale collation.** The comparison is UTF-16 code-unit order, so `B` sorts before `a` and
 * the answer is the same in every browser whatever its language. A model comparing two runs, or
 * reading a sorted list back to a user, must not get a different order because the user's Chrome
 * is set to another locale. `-n` reads the leading number of a line and treats a line with none
 * as zero, which is GNU's rule and how a stray heading ends up first instead of mangled.
 */
export const sort: CommandEntry = {
	usage: USAGE,
	summary: 'sort lines; -n compares numbers, -r reverses, -u drops duplicates',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), { switches: 'nru' })
		if (!parsed.ok) return usageError('sort', parsed.error, USAGE)

		const input = await readInputs('sort', parsed.args.operands, ctx)
		if (!input.ok) return { text: input.text, status: 1 }

		const notes: string[] = []
		const lines: string[] = []
		for (const entry of input.entries) {
			if (entry.kind === 'error') {
				notes.push(describeFsError('sort', entry.name, entry.error))
				continue
			}
			lines.push(...splitLines(entry.input.text))
		}

		const numeric = parsed.args.switches.has('n')
		const compare = numeric
			? (a: string, b: string) => leadingNumber(a) - leadingNumber(b)
			: (a: string, b: string) => compareText(a, b)

		// `Array.prototype.sort` is stable, so lines with equal keys keep the order they were read
		// in — which is what makes two runs over the same file comparable.
		const sorted = [...lines].sort(compare)
		const unique = parsed.args.switches.has('u') ? dedupe(sorted, numeric) : sorted
		const ordered = parsed.args.switches.has('r') ? [...unique].reverse() : unique
		const body = joinLines(ordered)

		return streamed(joinParts([body, ...notes].map((text) => ({ text }))), {
			stdout: body,
			notes,
			status: notes.length > 0 ? 1 : 0,
		})
	},
}

/** Code-unit order, said once: locale collation would make the answer depend on the browser. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0
}

/** The number a line starts with, or zero — GNU's rule for `sort -n` on a line with none. */
function leadingNumber(line: string): number {
	const match = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)/.exec(line)
	if (!match) return 0
	const value = Number(match[0])
	return Number.isFinite(value) ? value : 0
}

/** Drop lines whose sort key repeats the one before, which is what `-u` means once sorted. */
function dedupe(lines: string[], numeric: boolean): string[] {
	const kept: string[] = []
	let previous: string | undefined
	for (const line of lines) {
		const key = numeric ? String(leadingNumber(line)) : line
		if (key === previous) continue
		previous = key
		kept.push(line)
	}
	return kept
}
