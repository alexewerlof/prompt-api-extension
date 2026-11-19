import { describe, expect, it } from 'vitest'
import { wc } from './wc'
import { testContext } from './testing-context'

const tree = {
	'/home/user/a.md': 'one two\nthree\n',
	'/home/user/b.md': 'x',
	'/home/user/dir': { kind: 'dir' as const },
}

const run = (line: string) => wc.run(line.split(' '), testContext(tree))

describe('wc', () => {
	it('prints lines, words and characters by default', async () => {
		expect((await run('wc a.md')).text).toBe('2 3 14 a.md')
	})

	it('counts a file with no trailing newline as one line', async () => {
		expect((await run('wc b.md')).text).toBe('1 1 1 b.md')
	})

	it('prints only the columns that were asked for', async () => {
		expect((await run('wc -l a.md')).text).toBe('2 a.md')
		expect((await run('wc -c a.md')).text).toBe('14 a.md')
		expect((await run('wc -lw a.md')).text).toBe('2 3 a.md')
	})

	it('adds a total line for several files', async () => {
		expect((await run('wc -l a.md b.md')).text).toBe('2 a.md\n1 b.md\n3 total')
	})

	it('reports an unreadable path and keeps counting the rest', async () => {
		const result = await run('wc -l a.md dir')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`2 a.md\nwc: cannot open 'dir': Is a directory`)
	})

	it('says there is no input rather than waiting for one', async () => {
		expect(await run('wc')).toEqual({
			text: 'wc: no input; pass a file name, or put this command after a |',
			status: 1,
		})
	})

	it('counts the pipe above it with no name and no total', async () => {
		// `grep pricing x | wc -l` has to answer with a number, not with a number and a label.
		expect(await wc.run(['wc', '-l'], testContext(tree, { stdin: 'one\ntwo\nthree\n' }))).toEqual({
			text: '3',
			status: 0,
		})
	})
})
