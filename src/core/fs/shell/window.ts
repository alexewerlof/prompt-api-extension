import { inputError, readInputs } from './input'
import { parseArgs, parseCount } from './args'
import { joinLines, splitLines } from './lines'
import { joinParts, joinStream, streamed, usageError, type OutputPart } from './output'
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

	const input = await readInputs(window.command, parsed.args.operands, ctx)
	if (!input.ok) return { text: input.text, status: 1 }

	const parts: OutputPart[] = []
	const chunks: string[] = []
	const notes: string[] = []
	let failed = false

	for (const entry of input.entries) {
		if (entry.kind === 'error') {
			// A path that cannot be read is reported beside the others, not instead of them — and
			// it is a note, so a pipe does not receive a sentence as if it were a line of the file.
			const message = inputError(window.command, entry)
			parts.push({ text: message })
			notes.push(message)
			failed = true
			continue
		}

		const text = joinLines(window.select(splitLines(entry.input.text), count))
		// A header only when several inputs were named, as GNU prints it: one input needs none.
		const named = input.entries.length > 1
		parts.push({ header: named ? entry.input.name : undefined, text })
		chunks.push(text)
	}

	return streamed(joinParts(parts), { stdout: joinStream(chunks), notes, status: failed ? 1 : 0 })
}
