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

	it('says there is no stdin rather than waiting for one', async () => {
		expect(await run('cat')).toEqual({
			text: 'cat: no stdin in this shell; pass a file name',
			status: 1,
		})
	})

	it('reports a missing file and still prints the others', async () => {
		const result = await run('cat Documents/a.md nope')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`==> Documents/a.md <==\nalpha\ncat: cannot open 'nope': No such file or directory`)
	})

	it('refuses a directory', async () => {
		expect((await run('cat Documents/sub')).text).toBe(`cat: cannot open 'Documents/sub': Is a directory`)
	})

	it('refuses an option, since the only way to name a file that starts with - is --', async () => {
		expect((await run('cat -n Documents/a.md')).status).toBe(2)
	})
})
