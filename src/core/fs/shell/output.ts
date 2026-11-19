import { MAX_TOOL_CHARS } from '../../tool-text'
import type { CommandOutput, ShellResult } from './types'

/**
 * How output is shaped.
 *
 * Three rules, each of which exists because a small model reads the result and nothing else:
 * a clip says which narrower command would have worked, a file's content is announced by a
 * header rather than by a bare newline, and a failure is one line that starts with the command
 * — so `exit 1` never has to be guessed from silence.
 */

/** Output that succeeded. */
export function output(text: string): CommandOutput {
	return { text, status: 0 }
}

/** Output that failed, in the shape GNU uses for "ran, but not happily" (grep's no-match). */
export function failure(text: string): CommandOutput {
	return { text, status: 1 }
}

/**
 * A usage or syntax failure. GNU reserves 2 for these, and so does this shell: a wrong
 * command line and a command that ran and failed are different things to recover from.
 */
export function misuse(text: string): CommandOutput {
	return { text, status: 2 }
}

/**
 * A result whose pipe payload or diagnostics differ from what it prints.
 *
 * A pipe carries data, and a diagnostic is not data: `find` reporting an unreachable root, or
 * `grep` reporting no matches, must reach the model without being counted by the `wc -l` on the
 * other side of the `|`. So a command that mixes the two says which is which — `text` is printed,
 * `stdout` is piped (defaulting to the text), and `notes` is printed beside the result but never
 * piped. A single command's shape is unchanged, which is why most commands still use `output`.
 */
export function streamed(
	text: string,
	options: { stdout?: string; notes?: string[]; status?: number } = {},
): CommandOutput {
	const { stdout, notes = [], status = 0 } = options
	return {
		text,
		status,
		...(stdout !== undefined && stdout !== text ? { stdout } : {}),
		...(notes.length > 0 ? { notes } : {}),
	}
}

/** `head: invalid option -- 'c'` followed by the line that would have worked. */
export function usageError(command: string, reason: string, usage: string): CommandOutput {
	return misuse(`${command}: ${reason}\nusage: ${usage}`)
}

/** One piece of a result: an announced file, or a line about a path that failed. */
export interface OutputPart {
	/** `==> path <==`, when this part is a file's content. */
	header?: string
	text: string
}

/**
 * Join a command's parts in the order its operands were given.
 *
 * Exactly one newline sits between two parts, whatever the previous one ended with, which is the
 * shape GNU prints: a header follows the previous file's last line with no blank line, and a
 * failure sits where its operand was. Errors keep their position rather than being gathered at
 * the end, because which file failed is read from the order as much as from the words.
 */
export function joinParts(parts: OutputPart[]): string {
	let result = ''
	for (const part of parts) {
		if (result !== '' && !result.endsWith('\n')) result += '\n'
		result += part.header ? `${fileHeader(part.header)}\n${part.text}` : part.text
	}
	return result
}

/**
 * Announce a file before its content, the way GNU does when more than one is named.
 */
export function fileHeader(path: string): string {
	return `==> ${path} <==`
}

/**
 * Join what a pipe carries, the way `joinParts` joins what a reader sees.
 *
 * One newline sits between two chunks whatever the previous one ended with, so a file that ends
 * without a newline cannot glue its last line to the next file's first — a merge a model has no
 * way to notice, and the reason `cat` does not simply concatenate.
 */
export function joinStream(chunks: string[]): string {
	return joinParts(chunks.map((text) => ({ text })))
}

/**
 * Clip a whole result, once, at the end.
 *
 * The marker names the narrower commands rather than saying "truncated": a model that knows how
 * to get the rest of the text spends one step, and a model told only that it was cut spends
 * three guessing. A document is read with `toc`, so it is named first — that is the command for
 * "this file is long", and the one a clipped `cat` needs. `maxChars` is a parameter so a test can
 * pin the boundary.
 */
export function clipOutput(text: string, maxChars = MAX_TOOL_CHARS): string {
	if (text.length <= maxChars) return text
	return `${text.slice(0, maxChars)}\n… (output clipped at ${maxChars} characters; narrow it: \`toc <file>\` for its headings, \`toc -s "## Heading" <file>\` for one section, head -n 40 <file>, tail -n 20 <file>, grep -n <text> <dir>, or pipe one command into another)`
}

/** The status line a failed command leaves; the terminal and the tool both use it. */
export function exitLine(status: number): string {
	return `exit ${status}`
}

/**
 * What the model reads for a shell call: the output itself.
 *
 * A string result is sent as text. An object would be serialized to JSON, so every newline and
 * quote in a page would reach the model escaped — the same content, more tokens, and harder to
 * read. The status rides the end only when it is not zero, where a failure is something to act on.
 * The command is not included: it is already the tool call's own input and the echo's first line.
 */
export function shellResultText(result: Pick<ShellResult, 'output' | 'status'>): string {
	if (result.status === 0) return result.output
	return [result.output, exitLine(result.status)].filter(Boolean).join('\n')
}

/**
 * `1 file`, `3 files` — GNU's wording, so a count the model reads matches its own habit.
 *
 * The plural is a parameter rather than an `-s` suffix: "match" is not the sort of word a rule
 * gets right, and a wrong plural in a tool result is the kind of detail a small model copies.
 */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
	return `${count} ${count === 1 ? singular : pluralForm}`
}
