import { describe, expect, it } from 'vitest'
import { uniq } from './uniq'
import { testContext } from './testing-context'

const tree = {
	'/home/user/runs.txt': 'a\na\nb\na\n',
	'/home/user/dir': { kind: 'dir' as const },
}

const run = (line: string) => uniq.run(line.split(' '), testContext(tree))

describe('uniq', () => {
	it('drops adjacent duplicates and keeps a repeat that is not adjacent', async () => {
		// Adjacent is the whole meaning: `uniq` is the second half of `sort | uniq -c`.
		expect((await run('uniq runs.txt')).text).toBe('a\nb\na\n')
	})

	it('counts each run with -c, padded to the widest count', async () => {
		expect((await run('uniq -c runs.txt')).text).toBe('2 a\n1 b\n1 a\n')
	})

	it('counts what the pipe above it produced', async () => {
		const piped = testContext({}, { stdin: 'x\nx\nx\ny\n' })
		expect((await uniq.run(['uniq', '-c'], piped)).text).toBe('3 x\n1 y\n')
	})

	it('prints nothing for an empty input, rather than an empty line', async () => {
		const empty = testContext({}, { stdin: '' })
		expect(await uniq.run(['uniq'], empty)).toEqual({ text: '', status: 0 })
	})

	it('reports a path it could not read and keeps the rest', async () => {
		const result = await run('uniq runs.txt dir')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`a\nb\na\nuniq: cannot open 'dir': Is a directory`)
	})

	it('says there is no input when nothing is piped and no path is given', async () => {
		expect(await run('uniq')).toEqual({
			text: 'uniq: no input; pass a file name, or put this command after a |',
			status: 1,
		})
	})
})
