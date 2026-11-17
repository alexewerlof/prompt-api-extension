import { describeFsError } from '../errors'
import { parseArgs, parseCount } from './args'
import { joinLines, splitLines } from './lines'
import { failure, joinParts, output, usageError, type OutputPart } from './output'
import type { CommandOutput, ShellContext } from './types'

/**
 * The one implementation behind `head` and `tail`.
 *
 * They differ in which slice of the lines they print and in nothing else: the option forms, the
 * default, the multi-file headers and the "one bad path does not lose the others" rule are the
 * same, and a second copy of them would drift.
 */

export interface LineWindow {
	command: string
	usage: string
	/** Which lines of a file this command prints. */
	select(lines: string[], count: number): string[]
}

/** GNU's default for both commands, and the number a model is most likely to assume. */
export const DEFAULT_LINES = 10

export async function runLineWindow(argv: string[], ctx: ShellContext, window: LineWindow): Promise<CommandOutput> {
	// `-n N`, `-nN` and the classic `-N` all work: real authors write all three, and refusing two
	// of them costs a step every time.
	const parsed = parseArgs(argv.slice(1), { values: ['n'], numericShorthand: true })
	if (!parsed.ok) return usageError(window.command, parsed.error, window.usage)

	const raw = parsed.args.values.get('n') ?? String(DEFAULT_LINES)
	const count = parseCount(raw)
	if (count === undefined) return usageError(window.command, `invalid number of lines: '${raw}'`, window.usage)

	const operands = parsed.args.operands
	if (operands.length === 0) return failure(`${window.command}: no stdin in this shell; pass a file name`)

	const parts: OutputPart[] = []
	let failed = false
	for (const operand of operands) {
		try {
			const lines = splitLines(await ctx.fs.read(operand))
			// A header only when several files were named, as GNU prints it: one file needs none.
			parts.push({
				header: operands.length > 1 ? operand : undefined,
				text: joinLines(window.select(lines, count)),
			})
		} catch (error) {
			// A path that cannot be read is reported beside the others, not instead of them.
			parts.push({ text: describeFsError(window.command, operand, error) })
			failed = true
		}
	}

	const text = joinParts(parts)
	return failed ? { text, status: 1 } : output(text)
}
