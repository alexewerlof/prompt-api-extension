import { describe, expect, it } from 'vitest'
import { head } from './head'
import { testContext } from './testing-context'

const numbered = Array.from({ length: 15 }, (_, index) => `line ${index + 1}`).join('\n')
const tree = {
	'/home/user/long.md': `${numbered}\n`,
	'/home/user/short.md': 'one\ntwo\n',
	'/home/user/other.md': 'other\n',
}

const run = (line: string) => head.run(line.split(' '), testContext(tree))

describe('head', () => {
	it('prints the first ten lines by default', async () => {
		expect((await run('head long.md')).text).toBe(`${numbered.split('\n').slice(0, 10).join('\n')}\n`)
	})

	it('accepts -n N, -nN and the classic -N alike', async () => {
		expect((await run('head -n 2 long.md')).text).toBe('line 1\nline 2\n')
		expect((await run('head -n2 long.md')).text).toBe('line 1\nline 2\n')
		expect((await run('head -2 long.md')).text).toBe('line 1\nline 2\n')
	})

	it('prints a short file whole', async () => {
		expect((await run('head -n 5 short.md')).text).toBe('one\ntwo\n')
	})

	it('prints nothing for -n 0', async () => {
		expect(await run('head -n 0 long.md')).toEqual({ text: '', status: 0 })
	})

	it('announces each file when several are named', async () => {
		expect((await run('head -n 1 short.md other.md')).text).toBe('==> short.md <==\none\n==> other.md <==\nother\n')
	})

	it('reports a missing file and still prints the rest', async () => {
		const result = await run('head -n 1 nope short.md')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`head: cannot open 'nope': No such file or directory\n==> short.md <==\none\n`)
	})
	it('says there is no input rather than waiting for one', async () => {
		expect(await run('head')).toEqual({
			text: 'head: no input; pass a file name, or put this command after a |',
			status: 1,
		})
	})

	it('prints the first lines of the pipe above it, with no header', async () => {
		const piped = testContext({}, { stdin: 'one\ntwo\nthree\n' })
		expect(await head.run(['head', '-n', '2'], piped)).toEqual({ text: 'one\ntwo\n', status: 0 })
	})

	it('refuses a count that is not a whole number', async () => {
		const result = await run('head -n 1e3 long.md')
		expect(result.status).toBe(2)
		expect(result.text).toBe(`head: invalid number of lines: '1e3'\nusage: head [-n N] [file ...]`)
	})

	it('refuses -c, the byte form it does not implement', async () => {
		expect((await run('head -c 10 long.md')).text).toContain('usage: head [-n N] [file ...]')
	})
})
