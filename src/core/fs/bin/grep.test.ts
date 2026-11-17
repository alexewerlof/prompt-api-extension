import { describe, expect, it } from 'vitest'
import { grep } from './grep'
import { testContext } from './testing-context'
import type { TreeEntry } from './testing'

const tree = {
	'/home/user/Documents/a.md': 'alpha\nBeta here\n',
	'/home/user/Documents/nested/c.md': 'deep alpha\n',
	'/home/user/notes.md': 'nothing to see\n',
	'/home/user/version.txt': 'v1x2 released\n',
}

const run = (line: string, source: Record<string, string | TreeEntry> = tree) =>
	grep.run(line.split(' '), testContext(source))

describe('grep', () => {
	it('prefixes every hit with its path', async () => {
		expect((await run('grep alpha Documents')).text).toBe('Documents/a.md:alpha\nDocuments/nested/c.md:deep alpha')
	})

	it('adds the line number with -n, so a hit can be read in one more call', async () => {
		expect((await run('grep -n Beta Documents')).text).toBe('Documents/a.md:2:Beta here')
	})

	it('ignores case with -i', async () => {
		expect((await run('grep -i beta Documents')).text).toBe('Documents/a.md:Beta here')
	})

	it('searches a single file', async () => {
		expect((await run('grep see notes.md')).text).toBe('notes.md:nothing to see')
	})

	it('matches literal text, so a dot is not a wildcard', async () => {
		// A pattern engine would match `1.2` against `1x2`; a literal search must not.
		expect((await run('grep 1.2 version.txt')).status).toBe(1)
		expect((await run('grep 1x2 version.txt')).text).toBe('version.txt:v1x2 released')
	})

	it('skips a file it may not read, and says how many it skipped', async () => {
		const result = await run('grep alpha Documents', {
			'/home/user/Documents/a.md': 'alpha\n',
			'/home/user/Documents/secret.md': { text: 'alpha hidden', mode: 0o600 },
		})
		expect(result.text).toBe('Documents/a.md:alpha\ngrep: skipped 1 path it could not read')
	})

	it('reports no matches with status 1 instead of printing nothing', async () => {
		expect(await run('grep zzz Documents')).toEqual({
			text: `grep: no matches for "zzz" in Documents`,
			status: 1,
		})
	})

	it('reports a path that does not exist as skipped rather than throwing', async () => {
		const result = await run('grep alpha nowhere')
		expect(result.status).toBe(1)
		expect(result.text).toBe('grep: no matches for "alpha" in nowhere\ngrep: skipped 1 path it could not read')
	})

	it('names a hit under the path as it was typed', async () => {
		expect((await run('grep see')).text).toBe('./notes.md:nothing to see')
	})

	it('refuses a pattern engine it does not implement', async () => {
		const result = await run('grep -E "a|b" Documents')
		expect(result.status).toBe(2)
		expect(result.text).toBe(`grep: invalid option -- 'E'\nusage: grep [-i] [-n] text [path ...]`)
	})

	it('asks for the search text when it is missing', async () => {
		expect((await run('grep')).status).toBe(2)
	})
})
