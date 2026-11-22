import { describe, expect, it } from 'vitest'
import { testContext } from '../../vfs/bin/testing-context'
import { matchesNameQuery, matchName, searchTree, type SearchEntry } from './search'

const tree = {
	'/home/user/notes.md': 'x',
	'/home/user/budget.json': '{}',
	'/home/user/Documents/report.md': 'x',
	'/home/user/Documents/q4.json': '{}',
	'/home/user/Documents/deep/x.md': 'x',
}
const ctx = testContext(tree, { cwd: '/home/user' })

/** The display paths a run reported, so a test states the answer rather than the wrapper. */
function displays(entries: SearchEntry[]): string[] {
	return entries.flatMap((entry) => (entry.kind === 'match' ? [entry.match.display] : []))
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

describe('matchesNameQuery', () => {
	it('is a substring match, ignoring case, when the query has no wildcard', () => {
		expect(matchesNameQuery('Q4-Report.md', 'report')).toBe(true)
		expect(matchesNameQuery('report.md', 'REPORT')).toBe(true)
		expect(matchesNameQuery('reports/x.md', 'report')).toBe(true)
		expect(matchesNameQuery('notes.md', 'report')).toBe(false)
	})

	it('treats a query with * or ? as a whole-name pattern', () => {
		expect(matchesNameQuery('report.md', '*.md')).toBe(true)
		expect(matchesNameQuery('report.md', 'report.??')).toBe(true)
		expect(matchesNameQuery('report.md', 'report')).toBe(true)
		// A pattern is anchored at both ends, so it does not behave like a substring.
		expect(matchesNameQuery('a-report.md', 'report')).toBe(true)
		expect(matchesNameQuery('a-report.md', '*report.md')).toBe(true)
		expect(matchesNameQuery('a-report.txt', '*.md')).toBe(false)
	})

	it('matches nothing for a query that is only spaces', () => {
		expect(matchesNameQuery('notes.md', '')).toBe(false)
		expect(matchesNameQuery('notes.md', '   ')).toBe(false)
	})

	it('trims a query before reading it', () => {
		expect(matchesNameQuery('notes.md', '  notes  ')).toBe(true)
	})
})

describe('searchTree', () => {
	it('reports every path below a root, the root itself first', async () => {
		const outcome = await searchTree(ctx.fs, { roots: ['.'] })
		expect(displays(outcome.entries)).toEqual([
			'.',
			'./Documents',
			'./Documents/deep',
			'./Documents/deep/x.md',
			'./Documents/q4.json',
			'./Documents/report.md',
			'./budget.json',
			'./notes.md',
		])
		expect(outcome.truncatedMatches).toBe(false)
		expect(outcome.truncatedPaths).toBe(false)
	})

	it('leaves the root out when the caller is searching inside a directory', async () => {
		const outcome = await searchTree(ctx.fs, { roots: ['.'], includeRoot: false })
		expect(displays(outcome.entries)).not.toContain('.')
		expect(displays(outcome.entries)).toContain('./notes.md')
	})

	it('bounds the depth, counting the root as zero', async () => {
		const outcome = await searchTree(ctx.fs, { roots: ['.'], maxDepth: 1 })
		expect(displays(outcome.entries)).toEqual(['.', './Documents', './budget.json', './notes.md'])
	})

	it('reports each match at the depth it was reached at, with its absolute path', async () => {
		const outcome = await searchTree(ctx.fs, {
			roots: ['.'],
			matches: (stat) => stat.name === 'x.md',
		})
		const match = outcome.entries.find((entry) => entry.kind === 'match')
		expect(match?.kind === 'match' ? match.match : null).toMatchObject({
			path: '/home/user/Documents/deep/x.md',
			display: './Documents/deep/x.md',
			depth: 3,
		})
	})

	it('keeps a failure at the position of the root that caused it', async () => {
		const outcome = await searchTree(ctx.fs, { roots: ['nope', 'notes.md'] })
		expect(outcome.entries[0]?.kind).toBe('error')
		const first = outcome.entries[0]
		expect(first?.kind === 'error' ? first.error.display : null).toBe('nope')
		expect(displays(outcome.entries)).toEqual(['notes.md'])
	})

	it('uses the display root the caller gives it', async () => {
		const outcome = await searchTree(ctx.fs, { roots: ['/home/user'], displayRoot: () => '~' })
		expect(displays(outcome.entries)[0]).toBe('~')
		expect(displays(outcome.entries)).toContain('~/notes.md')
	})

	it('says which bound stopped it, instead of pretending it finished', async () => {
		const capped = await searchTree(ctx.fs, { roots: ['.'], maxMatches: 2 })
		expect(displays(capped.entries)).toHaveLength(2)
		expect(capped.truncatedMatches).toBe(true)

		const walked = await searchTree(ctx.fs, { roots: ['.'], maxPaths: 2 })
		expect(displays(walked.entries)).toHaveLength(2)
		expect(walked.truncatedPaths).toBe(true)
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
		const outcome = await searchTree(limited.fs, { roots: ['.'] })
		expect(displays(outcome.entries)).toEqual(['.', './a.md', './secret'])
		expect(outcome.unreadable).toBe(1)
		expect(outcome.entries.some((entry) => entry.kind === 'error')).toBe(false)
	})
})
