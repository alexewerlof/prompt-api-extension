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
			segments: [{ command: 'pwd', text: '/home/user/Documents', status: 0 }],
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
			'/home/user/Documents$ curl example.com\ncommand not found: curl (commands: cat date find grep head help ls mount pwd tail uname wc whoami)',
		)
		expect(result.status).toBe(2)
	})

	it('reports a refused line as a result, not an exception', async () => {
		const result = await runShell('cat a.md | grep alpha', ctx)
		expect(result).toEqual({
			output: 'pipes are not supported; pass the path to grep instead',
			status: 2,
			segments: [],
		})
	})

	it('treats an empty line as nothing to run', async () => {
		expect(await runShell('   ', ctx)).toEqual({ output: '', status: 0, segments: [] })
	})

	it('returns each command on its own, without the echo the model reads', async () => {
		// The same content as `output`, split per command: a surface that draws its own prompt
		// must not have to parse `<cwd>$ ` back out of the string.
		const result = await runShell('pwd; ls', ctx)
		expect(result.segments).toEqual([
			{ command: 'pwd', text: '/home/user/Documents', status: 0 },
			{ command: 'ls', text: 'a.md', status: 0 },
		])
	})

	it('reports a segment that printed nothing as an empty text, not as no segment', async () => {
		// `ls` on an empty directory is a run that succeeded quietly, which the terminal still
		// shows as a block: the command line is the answer.
		const empty = testContext({ '/home/user/Documents/empty': { kind: 'dir' as const } })
		const result = await runShell('ls -l Documents/empty', empty)
		expect(result.segments).toEqual([{ command: 'ls -l Documents/empty', text: '', status: 0 }])
		expect(result.output).toBe('/home/user$ ls -l Documents/empty')
	})

	it('keeps a failed segment, so a chain shows which command failed', async () => {
		const result = await runShell('cat nope; pwd', ctx)
		expect(result.segments.map((segment) => segment.status)).toEqual([1, 0])
		expect(result.segments[0]?.text).toContain(`cat: cannot open 'nope'`)
	})

	it('clips a long result once, and says how to get the rest', async () => {
		const long = { '/home/user/Documents/big.md': `${'x'.repeat(500)}\n` }
		const result = await runShell('cat big.md', testContext(long, { cwd: '/home/user/Documents', maxChars: 120 }))
		expect(result.output.length).toBeLessThan(400)
		expect(result.output).toContain('clipped at 120 characters')
	})
})
