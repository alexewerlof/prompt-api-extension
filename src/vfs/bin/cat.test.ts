import { describe, expect, it } from 'vitest'
import { cat } from './cat'
import { testContext } from './testing-context'

const tree = {
	'/home/user/Documents/a.md': 'alpha\n',
	'/home/user/Documents/b.md': 'beta\n',
	'/home/user/Documents/sub': { kind: 'dir' as const },
}

const run = (line: string) => cat.run(line.split(' '), testContext(tree))

describe('cat', () => {
	it('prints one file as it is, with no header', async () => {
		expect(await run('cat Documents/a.md')).toEqual({ text: 'alpha\n', status: 0 })
	})

	it('announces each file when several are named', async () => {
		expect((await run('cat Documents/a.md Documents/b.md')).text).toBe(
			'==> Documents/a.md <==\nalpha\n==> Documents/b.md <==\nbeta\n',
		)
	})

	it('says there is no input rather than waiting for one', async () => {
		expect(await run('cat')).toEqual({
			text: 'cat: no input; pass a file name, or put this command after a |',
			status: 1,
		})
	})

	it('prints the pipe above it when given no operand', async () => {
		// POSIX's rule, and the only input left once `|` exists.
		expect(await cat.run(['cat'], testContext(tree, { stdin: 'piped text\n' }))).toEqual({
			text: 'piped text\n',
			status: 0,
		})
	})

	it('takes the pipe between two files when - is named', async () => {
		const result = await cat.run(
			['cat', 'Documents/a.md', '-', 'Documents/b.md'],
			testContext(tree, { stdin: 'middle\n' }),
		)
		expect(result.text).toBe('==> Documents/a.md <==\nalpha\n==> - <==\nmiddle\n==> Documents/b.md <==\nbeta\n')
	})

	it('refuses - when nothing is piped in', async () => {
		expect(await run('cat -')).toEqual({
			text: 'cat: no stdin; - means the output of the command before the |',
			status: 1,
		})
	})

	it('reports a missing file and still prints the others', async () => {
		const result = await run('cat Documents/a.md nope')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`==> Documents/a.md <==\nalpha\ncat: cannot open 'nope': No such file or directory`)
	})

	it('pipes the contents without the headers or the failure lines', async () => {
		// A header is written for the reader; what the next stage receives is the two documents.
		const result = await run('cat Documents/a.md nope Documents/b.md')
		expect(result.stdout).toBe('alpha\nbeta\n')
		expect(result.notes).toEqual([`cat: cannot open 'nope': No such file or directory`])
	})

	it('refuses a directory', async () => {
		expect((await run('cat Documents/sub')).text).toBe(`cat: cannot open 'Documents/sub': Is a directory`)
	})

	it('refuses an option, since the only way to name a file that starts with - is --', async () => {
		expect((await run('cat -n Documents/a.md')).status).toBe(2)
	})
})
