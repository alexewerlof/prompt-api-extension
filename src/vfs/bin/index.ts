import { describeFsError, isFsError } from '../../core/fs/errors'
import { clipOutput } from '../../core/fs/shell/output'
import { parseShellLine, renderPipeline } from '../../core/fs/shell/parse'
import type { CommandOutput, Pipeline, ShellContext, ShellResult, ShellPipeline } from '../../core/fs/shell/types'
import { COMMAND_NAMES, COMMANDS, RENAMED_COMMANDS } from './registry'

/**
 * The shell's entry point.
 *
 * The registry lives in `registry.ts` because `help` reads it, and a module cannot be both the
 * list and an entry in the list. This file is only the runner: parse, dispatch, collect.
 */

/**
 * One pipeline's result: what is printed, and the status that belongs to it.
 *
 * The text is the diagnostics of every stage a pipe swallowed, then the last stage's own output —
 * so nothing a command said is lost merely because the next stage wanted its data instead. The
 * payload itself is not kept: a pipeline ends here, and what it handed on is its output.
 */
interface PipelineRun {
	text: string
	status: number
}

/**
 * Run one command line and report what a shell would have printed.
 *
 * Four rules make the result usable by a small model:
 *
 * - every pipeline is echoed as `<cwd>$ <command | command>`, with each stage's arguments
 *   re-quoted, so the model sees what its quoting produced and never has to guess the working
 *   directory — one echo for the whole pipeline, because one exit status belongs to it;
 * - a stage receives the previous stage's output as `stdin`, and no stage ever receives another
 *   stage's prose: a diagnostic is printed beside the result instead;
 * - a failure names the command and the path (`cat: cannot open 'x': No such file or directory`),
 *   so `exit 1` is never something to infer from silence;
 * - the whole result is clipped once, at the end, with a marker naming the narrower commands.
 *
 * Each pipeline is also returned on its own, without the echo, so the terminal can draw its own
 * prompt. The echo stays in `output` on purpose: the working directory belongs in the tail of
 * the request the model reads it in, and a surface that already names the directory would be
 * saying it twice.
 *
 * This function does not throw: a bad line, a missing command and an unreadable file are all
 * results, because a tool that throws hands the model a stack trace instead of a next step.
 */
export async function runShell(line: string, ctx: ShellContext): Promise<ShellResult> {
	const parsed = parseShellLine(line)
	if (!parsed.ok) return { output: parsed.error, status: 2, pipelines: [] }
	if (parsed.pipelines.length === 0) return { output: '', status: 0, pipelines: [] }

	const blocks: string[] = []
	const pipelines: ShellPipeline[] = []
	let status = 0

	/**
	 * Record one pipeline's run: the model's block and the terminal's row come from one place.
	 *
	 * `blocks` is the unclipped text, because the whole result is clipped once at the end — a
	 * per-pipeline clip would put a second marker inside the first. `pipelines` is clipped, so a
	 * page that draws its own rows cannot be handed a megabyte by one `cat`.
	 */
	const record = (command: string, echo: string, text: string, next: number) => {
		status = next
		pipelines.push({ command, text: clipOutput(text, ctx.maxChars), status })
		blocks.push(text === '' ? echo : `${echo}\n${text}`)
	}

	for (const pipeline of parsed.pipelines) {
		// `;` always runs, `&&` only after a success — the one piece of chaining worth having.
		if (pipeline.connector === 'and' && status !== 0) continue
		const command = renderPipeline(pipeline)
		const echo = `${ctx.cwd}$ ${command}`
		const run = await runPipeline(pipeline, ctx)
		record(command, echo, run.text, run.status)
	}

	return { output: clipOutput(blocks.join('\n'), ctx.maxChars), status, pipelines }
}

/**
 * Run the stages of one pipeline, feeding each the previous one's output.
 *
 * A stage that could not be run at all ends the pipeline: `head -c 10 x | wc -l` must not count
 * the lines of a usage error, because the command the model asked for never ran. A stage that
 * ran and failed does not — GNU keeps going, and `grep: no match | wc -l` printing `0` is the
 * answer the model wanted, not an error.
 *
 * The notes of a *middle* stage are printed where its output would have been: its text was handed
 * to the next stage as data, so anything that was a diagnostic rather than data would otherwise
 * vanish. The last stage prints its own text whole, which is why a single command's output is
 * byte-for-byte what it always was.
 */
async function runPipeline(pipeline: Pipeline, ctx: ShellContext): Promise<PipelineRun> {
	const notes: string[] = []
	let stdin: string | undefined
	let last: CommandOutput = { text: '', status: 0 }
	let status = 0

	for (const [index, stage] of pipeline.stages.entries()) {
		const [name, ...rest] = stage.words
		if (name === undefined) continue
		const entry = COMMANDS[name]

		if (!entry) {
			// A name that means something else elsewhere gets one sentence naming the real call,
			// because `md` is a wrong guess a model will make and a bare "not found" costs it a
			// second step to work out what it should have typed.
			const renamed = RENAMED_COMMANDS[name]
			const message = renamed
				? `${name} is \`${renamed}\` here: run \`${renamed} notes.md\` for a file's sections.`
				: `command not found: ${name} (commands: ${COMMAND_NAMES.join(' ')})`
			return { text: [...notes, message].join('\n'), status: 2 }
		}

		try {
			const result = await entry.run([name, ...rest], { ...ctx, stdin })
			status = result.status ?? 0
			if (index < pipeline.stages.length - 1) notes.push(...(result.notes ?? []))
			stdin = result.stdout ?? result.text
			last = result
			if (status === 2) break
		} catch (error) {
			const message = isFsError(error)
				? describeFsError(name, error.path ?? name, error)
				: `${name}: ${error instanceof Error ? error.message : String(error)}`
			return { text: [...notes, message].join('\n'), status: 1 }
		}
	}

	return { text: [...notes, last.text].filter((part) => part !== '').join('\n'), status }
}
