import { describeFsError } from '../errors'
import type { ShellContext } from './types'

/**
 * What a reader is pointed at, in one rule.
 *
 * Every command that reads text answers the same question the same way, so the answer lives
 * here rather than in each of them: the operands name files, `-` names the pipe, and no operand
 * at all means the pipe — because once `|` exists, the pipe is the only input a command has left
 * when nothing is named. That is POSIX's rule, and the reason `grep pricing` is a mistake worth a
 * sentence rather than a silent search of the working directory: a command that reads nothing and
 * prints nothing looks like a command that found nothing.
 *
 * Reading is not the same as resolving. A command that walks directories (`grep`) uses the
 * sentences below and does its own resolution, because a directory is not a file to read.
 */

/** The name a piped input is printed under, POSIX's own. */
export const STDIN_NAME = '-'

/** One input a command was given: the name to print beside it, the text, and where it came from. */
export interface ShellInput {
	/** The operand as typed, or `-` for the pipe. */
	name: string
	text: string
	from: 'stdin' | 'file'
}

/** One operand, in the order it was given: its content, or the error that replaced it. */
export type InputEntry = { kind: 'text'; input: ShellInput } | { kind: 'error'; name: string; error: unknown }

export type InputResult = { ok: true; entries: InputEntry[] } | { ok: false; text: string }

/** A command given nothing to read: neither a path nor a `|` above it. */
export function noInput(command: string): string {
	return `${command}: no input; pass a file name, or put this command after a |`
}

/** `-` with no pipe: the operand is right, the pipeline is missing. */
export function noStdin(command: string): string {
	return `${command}: no stdin; - means the output of the command before the |`
}

/**
 * Resolve a command's operands into inputs, reading each file in the order it was given.
 *
 * A path that cannot be read is an entry of its own rather than a thrown error, because one bad
 * operand must not lose the others — the caller prints it where it sat and keeps going. `-` may
 * appear anywhere in the list, so `cat a.md - b.md` is a pipe between two files.
 */
export async function readInputs(command: string, operands: string[], ctx: ShellContext): Promise<InputResult> {
	const entries: InputEntry[] = []

	if (operands.length === 0) {
		if (ctx.stdin === undefined) return { ok: false, text: noInput(command) }
		return { ok: true, entries: [stdinEntry(ctx.stdin)] }
	}

	for (const operand of operands) {
		if (operand === STDIN_NAME) {
			if (ctx.stdin === undefined) return { ok: false, text: noStdin(command) }
			entries.push(stdinEntry(ctx.stdin))
			continue
		}
		try {
			entries.push({ kind: 'text', input: { name: operand, text: await ctx.fs.read(operand), from: 'file' } })
		} catch (error) {
			entries.push({ kind: 'error', name: operand, error })
		}
	}

	return { ok: true, entries }
}

function stdinEntry(text: string): InputEntry {
	return { kind: 'text', input: { name: STDIN_NAME, text, from: 'stdin' } }
}

/** The error line for an operand that could not be read, in the command's own name. */
export function inputError(command: string, entry: { name: string; error: unknown }): string {
	return describeFsError(command, entry.name, entry.error)
}
