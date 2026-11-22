import { describe, expect, it } from 'vitest'
import { sort } from './sort'
import { testContext } from './testing-context'

const tree = {
	'/home/user/names.txt': 'pear\nApple\nbanana\npear\n',
	'/home/user/numbers.txt': '10\n9\n100\nno number\n',
	'/home/user/dir': { kind: 'dir' as const },
}

const run = (line: string) => sort.run(line.split(' '), testContext(tree))

describe('sort', () => {
	it('sorts by UTF-16 code unit, so the order does not follow the browser language', () => {
		// `A` before `b` is what makes two runs comparable: a locale-aware sort would answer
		// differently in a different browser, and a model comparing outputs would never know. The
		// sorted text is also the payload, so `streamed` does not repeat it.
		return expect(run('sort names.txt')).resolves.toEqual({
			text: 'Apple\nbanana\npear\npear\n',
			status: 0,
		})
	})

	it('drops duplicates with -u', async () => {
		expect((await run('sort -u names.txt')).text).toBe('Apple\nbanana\npear\n')
	})

	it('reverses with -r', async () => {
		expect((await run('sort -r names.txt')).text).toBe('pear\npear\nbanana\nApple\n')
	})

	it('compares numbers with -n, and reads a line with none as zero', async () => {
		expect((await run('sort -n numbers.txt')).text).toBe('no number\n9\n10\n100\n')
	})

	it('sorts what the pipe above it produced', async () => {
		const piped = testContext({}, { stdin: 'c\na\nb\n' })
		const result = await sort.run(['sort'], piped)
		expect(result.text).toBe('a\nb\nc\n')
		// The text ends with a newline, which `streamed` therefore does not repeat as a payload.
		expect(result.stdout).toBeUndefined()
	})

	it('reports a path it could not read and still sorts the rest', async () => {
		const result = await run('sort names.txt dir')
		expect(result.status).toBe(1)
		expect(result.text).toBe(`Apple\nbanana\npear\npear\nsort: cannot open 'dir': Is a directory`)
		expect(result.notes).toEqual([`sort: cannot open 'dir': Is a directory`])
	})

	it('says there is no input when nothing is piped and no path is given', async () => {
		expect(await run('sort')).toEqual({
			text: 'sort: no input; pass a file name, or put this command after a |',
			status: 1,
		})
	})

	it('refuses an option it does not have', async () => {
		const result = await run('sort -k 2 names.txt')
		expect(result.status).toBe(2)
		expect(result.text).toBe(`sort: invalid option -- 'k'\nusage: sort [-n] [-r] [-u] [path ...]`)
	})
})
