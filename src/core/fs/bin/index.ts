import { describeFsError, isFsError } from '../errors'
import { clipOutput } from '../shell/output'
import { parseShellLine, renderCommand } from '../shell/parse'
import type { ShellContext, ShellResult, ShellSegment } from '../shell/types'
import { COMMAND_NAMES, COMMANDS } from './registry'

/**
 * The shell's entry point.
 *
 * The registry lives in `registry.ts` because `help` reads it, and a module cannot be both the
 * list and an entry in the list. This file is only the runner: parse, dispatch, collect.
 */

/**
 * Run one command line and report what a shell would have printed.
 *
 * Three rules make the result usable by a small model:
 *
 * - every segment is echoed as `<cwd>$ <command line>`, with its arguments re-quoted, so the
 *   model sees what its quoting produced and never has to guess the working directory;
 * - a failure names the command and the path (`cat: cannot open 'x': No such file or directory`),
 *   so `exit 1` is never something to infer from silence;
 * - the whole result is clipped once, at the end, with a marker naming the narrower commands.
 *
 * Each segment is also returned on its own, without the echo, so the terminal can draw its own
 * prompt. The echo stays in `output` on purpose: the working directory belongs in the tail of
 * the request the model reads it in, and a surface that already names the directory would be
 * saying it twice.
 *
 * This function does not throw: a bad line, a missing command and an unreadable file are all
 * results, because a tool that throws hands the model a stack trace instead of a next step.
 */
export async function runShell(line: string, ctx: ShellContext): Promise<ShellResult> {
	const parsed = parseShellLine(line)
	if (!parsed.ok) return { output: parsed.error, status: 2, segments: [] }
	if (parsed.segments.length === 0) return { output: '', status: 0, segments: [] }

	const blocks: string[] = []
	const segments: ShellSegment[] = []
	let status = 0

	/**
	 * Record one command's run: the model's block and the terminal's row come from one place.
	 *
	 * `blocks` is the unclipped text, because the whole result is clipped once at the end — a
	 * per-command clip would put a second marker inside the first. `segments` is clipped, so a
	 * page that draws its own rows cannot be handed a megabyte by one `cat`.
	 */
	const record = (command: string, echo: string, text: string, next: number) => {
		status = next
		segments.push({ command, text: clipOutput(text, ctx.maxChars), status })
		blocks.push(text === '' ? echo : `${echo}\n${text}`)
	}

	for (const segment of parsed.segments) {
		// `;` always runs, `&&` only after a success — the one piece of chaining worth having.
		if (segment.connector === 'and' && status !== 0) continue
		const [name, ...rest] = segment.words
		if (name === undefined) continue
		const command = renderCommand(segment.words)
		const echo = `${ctx.cwd}$ ${command}`
		const entry = COMMANDS[name]

		if (!entry) {
			record(command, echo, `command not found: ${name} (commands: ${COMMAND_NAMES.join(' ')})`, 2)
			continue
		}

		try {
			const result = await entry.run([name, ...rest], ctx)
			record(command, echo, result.text, result.status ?? 0)
		} catch (error) {
			const message = isFsError(error)
				? describeFsError(name, error.path ?? name, error)
				: `${name}: ${error instanceof Error ? error.message : String(error)}`
			record(command, echo, message, 1)
		}
	}

	return { output: clipOutput(blocks.join('\n'), ctx.maxChars), status, segments }
}
