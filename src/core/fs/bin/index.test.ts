import { describe, expect, it } from 'vitest'
import { runShell } from './index'
import { testContext } from './testing-context'

const tree = {
	'/home/user/Documents/a.md': 'alpha\n',
	'/home/user/.config/local-browser-ai/config.md': 'redacted\n',
}
const ctx = testContext(tree, { cwd: '/home/user/Documents' })

describe('runShell', () => {
	it('echoes the working directory and the command before its output', async () => {
		expect(await runShell('pwd', ctx)).toEqual({
			output: '/home/user/Documents$ pwd\n/home/user/Documents',
			status: 0,
			pipelines: [{ command: 'pwd', text: '/home/user/Documents', status: 0 }],
		})
	})

	it('echoes the parsed arguments, so quoting is visible', async () => {
		expect((await runShell('grep "two words" a.md', ctx)).output.split('\n')[0]).toBe(
			'/home/user/Documents$ grep "two words" a.md',
		)
	})

	it('runs every segment of a ; chain and reports the last status', async () => {
		const result = await runShell('pwd; ls', ctx)
		expect(result.output).toBe('/home/user/Documents$ pwd\n/home/user/Documents\n/home/user/Documents$ ls\na.md')
		expect(result.status).toBe(0)
	})

	it('skips the rest of an && chain after a failure', async () => {
		const result = await runShell('cat nope && pwd', ctx)
		expect(result.output).toBe(`/home/user/Documents$ cat nope\ncat: cannot open 'nope': No such file or directory`)
		expect(result.status).toBe(1)
	})

	it('keeps running a ; chain after a failure', async () => {
		const result = await runShell('cat nope; pwd', ctx)
		expect(result.output).toContain('/home/user/Documents$ pwd')
		expect(result.status).toBe(0)
	})

	it('names the commands it has when given one it does not', async () => {
		const result = await runShell('curl example.com', ctx)
		expect(result.output).toBe(
			'/home/user/Documents$ curl example.com\ncommand not found: curl (commands: cat date find grep head help ls mount pwd sort tail toc uname uniq wc whoami)',
		)
		expect(result.status).toBe(2)
	})

	it('says what the names that mean something else are called here', async () => {
		// `md` is the markdown extension and MS-DOS's mkdir, so it is the wrong guess a model
		// actually makes. One sentence naming `toc` costs a line; a bare "not found" costs a step.
		const result = await runShell('md notes.md', ctx)
		expect(result.output).toBe(
			"/home/user/Documents$ md notes.md\nmd is `toc` here: run `toc notes.md` for a file's sections.",
		)
		expect(result.status).toBe(2)
	})

	it('does not advertise a renamed hint as a command', async () => {
		// A hint is not an alias: `help` and the command list must not mention it at all.
		const result = await runShell('help', ctx)
		expect(result.output).not.toContain('md-chunker')
	})

	it('reports a refused line as a result, not an exception', async () => {
		const result = await runShell('ls > out.txt', ctx)
		expect(result).toEqual({
			output: 'redirection is not supported; this shell is read-only',
			status: 2,
			pipelines: [],
		})
	})

	it('treats an empty line as nothing to run', async () => {
		expect(await runShell('   ', ctx)).toEqual({ output: '', status: 0, pipelines: [] })
	})

	it('returns each pipeline on its own, without the echo the model reads', async () => {
		// The same content as `output`, split per pipeline: a surface that draws its own prompt
		// must not have to parse `<cwd>$ ` back out of the string.
		const result = await runShell('pwd; ls', ctx)
		expect(result.pipelines).toEqual([
			{ command: 'pwd', text: '/home/user/Documents', status: 0 },
			{ command: 'ls', text: 'a.md', status: 0 },
		])
	})

	it('reports a pipeline that printed nothing as an empty text, not as no pipeline', async () => {
		// `ls` on an empty directory is a run that succeeded quietly, which the terminal still
		// shows as a block: the command line is the answer.
		const empty = testContext({ '/home/user/Documents/empty': { kind: 'dir' as const } })
		const result = await runShell('ls -l Documents/empty', empty)
		expect(result.pipelines).toEqual([{ command: 'ls -l Documents/empty', text: '', status: 0 }])
		expect(result.output).toBe('/home/user$ ls -l Documents/empty')
	})

	it('keeps a failed pipeline, so a chain shows which command failed', async () => {
		const result = await runShell('cat nope; pwd', ctx)
		expect(result.pipelines.map((pipeline) => pipeline.status)).toEqual([1, 0])
		expect(result.pipelines[0]?.text).toContain(`cat: cannot open 'nope'`)
	})

	it('clips a long result once, and says how to get the rest', async () => {
		const long = { '/home/user/Documents/big.md': `${'x'.repeat(500)}\n` }
		const result = await runShell('cat big.md', testContext(long, { cwd: '/home/user/Documents', maxChars: 120 }))
		expect(result.output.length).toBeLessThan(400)
		expect(result.output).toContain('clipped at 120 characters')
	})
})

describe('runShell with a pipeline', () => {
	it('echoes the whole pipeline and hands each stage the output of the one before', async () => {
		const result = await runShell('pwd | cat', ctx)
		expect(result.output).toBe('/home/user/Documents$ pwd | cat\n/home/user/Documents')
		expect(result.status).toBe(0)
		// One row per pipeline: the echo and the status belong to the pipeline, not to a stage.
		expect(result.pipelines).toEqual([{ command: 'pwd | cat', text: '/home/user/Documents', status: 0 }])
	})

	it('narrows an output, which is what the pipe is for', async () => {
		expect((await runShell('cat a.md | grep alpha', ctx)).output).toBe(
			'/home/user/Documents$ cat a.md | grep alpha\nalpha',
		)
	})

	it('prints a middle command’s diagnostics instead of piping them', async () => {
		// `grep: no matches` is a sentence for the reader, not a line for `wc` to count.
		const result = await runShell('grep zzz a.md | wc -l', ctx)
		expect(result.output).toBe('/home/user/Documents$ grep zzz a.md | wc -l\ngrep: no matches for "zzz" in a.md\n0')
		expect(result.status).toBe(0)
	})

	it('stops a pipeline whose command could not be run at all', async () => {
		// A usage error means the command the model asked for never ran, so there is nothing to count.
		const result = await runShell('cat -n a.md | wc -l', ctx)
		expect(result.output).toBe(
			`/home/user/Documents$ cat -n a.md | wc -l\ncat: invalid option -- 'n'\nusage: cat [file ...]`,
		)
		expect(result.status).toBe(2)
	})

	it('keys && to the pipeline’s status, not to its first command', async () => {
		expect((await runShell('cat a.md | grep alpha && pwd', ctx)).output).toContain('$ pwd')
		expect((await runShell('cat a.md | grep zzz && pwd', ctx)).output).not.toContain('$ pwd')
	})

	it('names a command inside a pipeline that does not exist', async () => {
		const result = await runShell('pwd | curl', ctx)
		expect(result.output).toBe(
			'/home/user/Documents$ pwd | curl\ncommand not found: curl (commands: cat date find grep head help ls mount pwd sort tail toc uname uniq wc whoami)',
		)
		expect(result.status).toBe(2)
	})
})
