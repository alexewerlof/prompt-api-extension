import { parseArgs } from '../../core/fs/shell/args'
import { inputError, readInputs } from '../../core/fs/shell/input'
import { joinParts, joinStream, streamed, usageError, type OutputPart } from '../../core/fs/shell/output'
import type { CommandEntry } from '../../core/fs/shell/types'

const USAGE = 'cat [file ...]'

/**
 * `cat` — print one file or several, in order.
 *
 * With more than one file each is announced by a header, GNU's shape, so two files whose text
 * runs together cannot be mistaken for one. The header is for the reader only: what a pipe
 * receives is the contents, with exactly one newline between them, because a header is not part
 * of the file and a `cat a.md b.md | grep x` should search the two documents and not the labels.
 *
 * With no operand at all it prints the pipe above it, which is POSIX's rule and the only input
 * left once a `|` exists; with neither it says so instead of waiting for a terminal that is not
 * there. `-` names the pipe explicitly, so `cat a.md - b.md` puts one between two files.
 */
export const cat: CommandEntry = {
	usage: USAGE,
	summary: 'print a file, or the pipe above it',
	run: async (argv, ctx) => {
		const parsed = parseArgs(argv.slice(1), {})
		if (!parsed.ok) return usageError('cat', parsed.error, USAGE)

		const input = await readInputs('cat', parsed.args.operands, ctx)
		if (!input.ok) return { text: input.text, status: 1 }

		const named = input.entries.length > 1
		const parts: OutputPart[] = []
		const chunks: string[] = []
		const notes: string[] = []
		let failed = false

		for (const entry of input.entries) {
			if (entry.kind === 'error') {
				const message = inputError('cat', entry)
				parts.push({ text: message })
				notes.push(message)
				failed = true
				continue
			}
			// A header only when several inputs were named: one file's content needs no label.
			parts.push({ header: named ? entry.input.name : undefined, text: entry.input.text })
			chunks.push(entry.input.text)
		}

		return streamed(joinParts(parts), { stdout: joinStream(chunks), notes, status: failed ? 1 : 0 })
	},
}
