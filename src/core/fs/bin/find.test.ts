import { describe, expect, it } from 'vitest'
import { parseShellLine } from '../shell/parse'
import { find, matchName } from './find'
import { testContext } from './testing-context'

const tree = {
	'/home/user/notes.md': 'x',
	'/home/user/budget.json': '{}',
	'/home/user/Documents/report.md': 'x',
	'/home/user/Documents/q4.json': '{}',
	'/home/user/Documents/deep/x.md': 'x',
	'/home/user/.config/local-browser-ai/settings.md': 'x',
}
const ctx = testContext(tree, { cwd: '/home/user' })

/** The lines a run prints, so a test states the answer rather than the wrapper. */
async function lines(command: string, context = ctx): Promise<string[]> {
	// Parsed the way the shell parses it, so quoting and stars behave as they would in a call.
	const parsed = parseShellLine(command)
	const words = parsed.ok ? parsed.segments[0]?.words : undefined
	if (!words) throw new Error(`unparseable: ${command}`)
	return (await find.run(words, context)).text.split('\n')
}

describe('matchName', () => {
	it('matches a literal name', () => {
		expect(matchName('notes.md', 'notes.md')).toBe(true)
		expect(matchName('notes.md', 'notes.mdx')).toBe(false)
		expect(matchName('Notes.md', 'notes.md')).toBe(false)
	})

	it('treats * as any run of characters, including none', () => {
		expect(matchName('*.md', 'a.md')).toBe(true)
		expect(matchName('*.md', '.md')).toBe(true)
		expect(matchName('*.md', 'a.md.bak')).toBe(false)
		expect(matchName('a*z', 'abcz')).toBe(true)
		expect(matchName('*', 'anything')).toBe(true)
	})

	it('treats ? as exactly one character', () => {
		expect(matchName('q?.json', 'q4.json')).toBe(true)
		expect(matchName('q?.json', 'q44.json')).toBe(false)
		expect(matchName('?', 'a')).toBe(true)
		expect(matchName('?', '')).toBe(false)
	})

	it('stays linear on a pattern that would make a backtracking matcher explode', () => {
		// The reason this is not a RegExp: `a*a*a*…b` against a long name is the classic
		// exponential case, and it must answer instantly.
		const pattern = `${'a*'.repeat(20)}b`
		const started = Date.now()
		expect(matchName(pattern, 'a'.repeat(400))).toBe(false)
		expect(Date.now() - started).toBeLessThan(50)
	})
})

describe('find', () => {
	it('prints every path below the working directory, the start point included', async () => {
		expect(await lines('find')).toEqual([
			'.',
			'./Documents',
			'./Documents/deep',
			'./Documents/deep/x.md',
			'./Documents/q4.json',
			'./Documents/report.md',
			'./budget.json',
			'./notes.md',
		])
	})

	it('filters by name, matching the basename and not the whole path', async () => {
		expect(await lines("find . -name '*.md'")).toEqual([
			'./Documents/deep/x.md',
			'./Documents/report.md',
			'./notes.md',
		])
		expect(await lines("find . -name 'q?.json'")).toEqual(['./Documents/q4.json'])
		expect(await lines('find . -name notes.md')).toEqual(['./notes.md'])
	})

	it('never shows a dot entry, because the app keeps its own bookkeeping there', async () => {
		// `.config/local-browser-ai/settings.md` exists in the tree and must stay invisible.
		expect(await lines('find')).not.toContain('./.config')
		expect((await lines("find . -name '*.md'")).join('\n')).not.toContain('settings.md')
	})

	it('bounds the depth with -maxdepth, counting the start point as zero', async () => {
		expect(await lines('find . -maxdepth 0')).toEqual(['.'])
		expect(await lines('find . -maxdepth 1')).toEqual(['.', './Documents', './budget.json', './notes.md'])
		expect(await lines('find . -maxdepth 2')).toEqual([
			'.',
			'./Documents',
			'./Documents/deep',
			'./Documents/q4.json',
			'./Documents/report.md',
			'./budget.json',
			'./notes.md',
		])
	})

	it('filters files and directories with -type', async () => {
		expect(await lines('find . -type d')).toEqual(['.', './Documents', './Documents/deep'])
		expect(await lines('find . -type f')).toEqual([
			'./Documents/deep/x.md',
			'./Documents/q4.json',
			'./Documents/report.md',
			'./budget.json',
			'./notes.md',
		])
	})

	it('accepts the predicate before the path, as GNU does', async () => {
		expect(await lines("find -name '*.json' .")).toEqual(['./Documents/q4.json', './budget.json'])
	})

	it('names a file operand as it was typed, so the answer is the call', async () => {
		expect(await lines('find notes.md')).toEqual(['notes.md'])
		expect(await lines("find notes.md -name '*.txt'")).toEqual(['find: no matches for "*.txt" in notes.md'])
	})

	it('joins a root that already ends in a separator without doubling it', async () => {
		expect(await lines('find Documents/ -maxdepth 1')).toEqual([
			'Documents/',
			'Documents/deep',
			'Documents/q4.json',
			'Documents/report.md',
		])
	})

	it('says so when nothing matches, instead of printing nothing', async () => {
		const result = await find.run(['find', '.', '-name', '*.txt'], ctx)
		expect(result.status).toBe(1)
		expect(result.text).toBe('find: no matches for "*.txt" in .')
	})

	it('reports a root it cannot reach and keeps the rest of the run', async () => {
		const result = await find.run(['find', 'nope', 'notes.md'], ctx)
		expect(result.status).toBe(1)
		expect(result.text).toBe(["find: cannot access 'nope': No such file or directory", 'notes.md'].join('\n'))
	})

	it('counts a directory it may not read and carries on', async () => {
		const limited = testContext(
			{
				'/home/user/a.md': 'x',
				'/home/user/secret': { kind: 'dir' as const, mode: 0o700 },
				'/home/user/secret/x.md': { text: 'x', mode: 0o700 },
			},
			{ cwd: '/home/user' },
		)
		const result = await find.run(['find', '.'], limited)
		expect(result.status).toBe(0)
		expect(result.text).toBe(['.', './a.md', './secret', 'find: skipped 1 path it could not read'].join('\n'))
	})

	it('refuses a -type it does not have, naming the two that work', async () => {
		const result = await find.run(['find', '.', '-type', 'l'], ctx)
		expect(result.status).toBe(2)
		expect(result.text).toContain("invalid -type 'l'")
		expect(result.text).toContain('use f for files, d for directories')
		expect(result.text).toContain('usage: find')
	})

	it('refuses a -maxdepth that is not a whole number', async () => {
		const result = await find.run(['find', '.', '-maxdepth', '2x'], ctx)
		expect(result.status).toBe(2)
		expect(result.text).toContain("invalid -maxdepth '2x'")
	})

	it('refuses an option it does not have', async () => {
		const result = await find.run(['find', '.', '-size', '10'], ctx)
		expect(result.status).toBe(2)
		expect(result.text).toContain('usage: find')
	})
})
