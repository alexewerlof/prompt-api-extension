import { describe, expect, it } from 'vitest'
import { tail } from './tail'
import { testContext } from './testing-context'

const numbered = Array.from({ length: 15 }, (_, index) => `line ${index + 1}`).join('\n')
const tree = {
	'/home/user/long.md': `${numbered}\n`,
	'/home/user/short.md': 'one\ntwo\n',
}

const run = (line: string) => tail.run(line.split(' '), testContext(tree))

describe('tail', () => {
	it('prints the last ten lines by default', async () => {
		expect((await run('tail long.md')).text).toBe(`${numbered.split('\n').slice(-10).join('\n')}\n`)
	})

	it('accepts -n N, -nN and the classic -N alike', async () => {
		expect((await run('tail -n 2 long.md')).text).toBe('line 14\nline 15\n')
		expect((await run('tail -n2 long.md')).text).toBe('line 14\nline 15\n')
		expect((await run('tail -2 long.md')).text).toBe('line 14\nline 15\n')
	})

	it('prints a short file whole', async () => {
		expect((await run('tail -n 9 short.md')).text).toBe('one\ntwo\n')
	})

	it('prints nothing for -n 0, where slice(-0) would have printed everything', async () => {
		expect(await run('tail -n 0 long.md')).toEqual({ text: '', status: 0 })
	})

	it('refuses -f by name, since there is nothing to follow', async () => {
		const result = await run('tail -f long.md')
		expect(result.status).toBe(2)
		expect(result.text).toBe(`tail: invalid option -- 'f'\nusage: tail [-n N] [file ...]`)
	})

	it('says there is no input rather than waiting for one', async () => {
		expect(await run('tail')).toEqual({
			text: 'tail: no input; pass a file name, or put this command after a |',
			status: 1,
		})
	})

	it('prints the last lines of the pipe above it', async () => {
		// The call this exists for: the tail of what a `find` or a `grep` produced.
		const piped = testContext({}, { stdin: 'one\ntwo\nthree\n' })
		expect(await tail.run(['tail', '-n', '2'], piped)).toEqual({ text: 'two\nthree\n', status: 0 })
	})
})
