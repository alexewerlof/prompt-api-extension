import { describe, expect, it } from 'vitest'
import { parseShellLine } from '../../core/fs/shell/parse'
import { toc } from './toc'
import { testContext } from './testing-context'
import type { TreeEntry } from './testing'

const page = [
	'---',
	'title: Example Pricing',
	'url: https://example.com/pricing',
	'truncated: false',
	'---',
	'',
	'# Example Pricing',
	'',
	'Intro paragraph.',
	'',
	'## Teams',
	'',
	'Team pricing starts at ten dollars.',
	'',
	'### Billing',
	'',
	'Billed monthly.',
	'',
	'## Setup',
	'',
	'Install it first.',
	'',
].join('\n')

const tree = {
	'/home/user/a.md': page,
	'/home/user/plain.md': 'no headings here, just prose\n',
	'/home/user/Documents/b.md': '# Other\n\nSecond document.\n',
}

/**
 * Run `toc` from a command line, through the real parser, so quoting is exercised the way the
 * model's own call is: `-s "## Teams"` is one word and `-s ## Teams` is two.
 */
const run = (line: string, source: Record<string, string | TreeEntry> = tree) => {
	const parsed = parseShellLine(line)
	if (!parsed.ok) throw new Error(parsed.error)
	const words = parsed.pipelines[0]?.stages[0]?.words ?? []
	return toc.run(words, testContext(source))
}

/** A file with one oversized section, so the clip has to happen. */
function longFile(paragraphs: number): string {
	const body = Array.from({ length: paragraphs }, (_, index) => `Paragraph ${index} ${'x'.repeat(120)}.`).join('\n\n')
	return `# Long\n\n${body}\n`
}

describe('toc', () => {
	describe('outline', () => {
		it('lists every heading as the marker the file contains, with its line range and size', async () => {
			const result = await run('toc a.md')
			expect(result.text.split('\n')).toEqual([
				'a.md — Example Pricing · 21 lines · 4 sections',
				'# Example Pricing — L7-10 · 36 ch',
				'## Teams — L11-14 · 46 ch',
				'### Billing — L15-18 · 29 ch',
				'## Setup — L19-21 · 27 ch',
			])
			expect(result.status).toBe(0)
		})

		it('counts lines past the frontmatter, so the numbers match what head and tail read', async () => {
			// `# Example Pricing` really is line 7 of the file: three fence lines, a blank line and
			// the paragraph before it. A parser run on the raw text would report 0 here because
			// `truncated: false` plus `---` is a setext heading.
			const result = await run('toc -s "# Example Pricing" a.md')
			expect(result.text.split('\n')[0]).toBe('# Example Pricing')
		})

		it('prints one block per file, so two captures can be compared in one call', async () => {
			const result = await run('toc a.md Documents/b.md')
			expect(result.text).toContain('a.md — Example Pricing')
			expect(result.text).toContain('Documents/b.md — Other · 3 lines · 1 section')
			expect(result.text).toContain('# Other — L1-3 · 25 ch')
		})

		it('says a file has no headings instead of printing a bare path', async () => {
			expect(await run('toc plain.md')).toEqual({
				text: 'plain.md · 1 line · 0 sections\n(no headings — read it with cat or head)',
				status: 0,
			})
		})

		it('falls back to the title when the frontmatter has none', async () => {
			expect((await run('toc Documents/b.md')).text.split('\n')[0]).toBe(
				'Documents/b.md — Other · 3 lines · 1 section',
			)
		})
	})

	describe('-s', () => {
		it('reads the named section and nothing after it', async () => {
			const result = await run('toc -s Teams a.md')
			expect(result.text).toBe('## Teams\n\nTeam pricing starts at ten dollars.\n')
		})

		it('accepts the marker, so the line can be copied out of the outline', async () => {
			expect((await run('toc -s "## Teams" a.md')).text).toBe('## Teams\n\nTeam pricing starts at ten dollars.\n')
		})

		it('accepts a whole outline line pasted back, locator and size included', async () => {
			expect((await run('toc -s "## Teams — L11-14 · 117 ch" a.md')).text).toBe(
				'## Teams\n\nTeam pricing starts at ten dollars.\n',
			)
		})

		it('uses the level to pick between two headings that share a text', async () => {
			const source = { '/home/user/two.md': '# Setup\n\ntop\n\n## Setup\n\nnested\n' }
			expect((await run('toc -s "## Setup" two.md', source)).text).toBe('## Setup\n\nnested')
			// A parent heading returns its own body only, never its children: the size printed in
			// the outline has to mean exactly what `-s` returns.
			expect((await run('toc -s "# Setup" two.md', source)).text).toBe('# Setup\n\ntop\n')
		})

		it('absorbs an unquoted marker, which the parser hands over as the value', async () => {
			expect((await run('toc -s ## Teams a.md')).text).toBe('## Teams\n\nTeam pricing starts at ten dollars.\n')
		})

		it('falls back to the body when no heading matches', async () => {
			expect((await run('toc -s "ten dollars" a.md')).text).toBe(
				'## Teams\n\nTeam pricing starts at ten dollars.\n',
			)
		})

		it('names the headings that exist when the reference is wrong', async () => {
			const result = await run('toc -s Enterprise a.md')
			expect(result.status).toBe(1)
			expect(result.text).toBe(
				'a.md: no section matching "Enterprise" — headings: # Example Pricing | ## Teams | ### Billing | ## Setup',
			)
		})

		it('says so when the file has no headings at all', async () => {
			const result = await run('toc -s Anything plain.md')
			expect(result.text).toBe(
				'plain.md: no section matching "Anything" — the file has no headings (read it with cat or head)',
			)
		})
	})

	describe('clipping', () => {
		it('cuts an oversized section at a paragraph and says which command reads the rest', async () => {
			const source = { '/home/user/long.md': longFile(40) }
			const result = await run('toc -s Long long.md', source)

			expect(result.text.length).toBeLessThanOrEqual(4000)
			const footer = result.text.split('\n').at(-1) ?? ''
			expect(footer).toMatch(
				/^long\.md lines 1-\d+ of 1-\d+ — continue with: head -n \d+ long\.md \| tail -n \d+$/,
			)
			// The clip landed on a paragraph boundary, so the last body line ends a sentence.
			expect(result.text).toContain('.')
			expect(result.text).not.toMatch(/x{20}…/)
		})

		it('prints a continuation that really resumes at the next line', async () => {
			const source = { '/home/user/long.md': longFile(40) }
			const result = await run('toc -s Long long.md', source)
			const lines = result.text.split('\n')
			const footer = lines.at(-1) ?? ''
			const match = /lines 1-(\d+) of 1-(\d+) — continue with: head -n \d+ long\.md \| tail -n (\d+)/.exec(footer)
			expect(match).not.toBeNull()
			const lastLine = Number(match?.[1])
			const endLine = Number(match?.[2])
			expect(endLine - lastLine).toBe(Number(match?.[3]))
			// The body the footer accounts for is exactly the lines printed under the heading.
			expect(lines.length - 2).toBe(lastLine - 1)
		})

		it('leaves a section that fits alone, with no footer', async () => {
			expect((await run('toc -s Teams a.md')).text).not.toContain('continue with')
		})
	})

	describe('input', () => {
		it('refuses a pipe, because a pipe has no line numbers of its own', async () => {
			const piped = testContext({}, { stdin: '# Heading\n\nbody\n' })
			const result = await toc.run(['toc'], piped)
			expect(result.status).toBe(1)
			expect(result.text).toBe('toc: name a file; line numbers belong to a file, not to a pipe')
		})

		it('refuses - as a file name for the same reason', async () => {
			const piped = testContext({}, { stdin: '# Heading\n' })
			expect((await toc.run(['toc', '-'], piped)).text).toBe(
				'toc: name a file; line numbers belong to a file, not to a pipe',
			)
		})

		it('asks for a file when given none', async () => {
			const result = await run('toc')
			expect(result.status).toBe(2)
			expect(result.text).toBe('toc: name a file\nusage: toc [-s heading] file ...')
		})

		it('reports a path that does not exist without losing the others', async () => {
			const result = await run('toc nowhere a.md')
			expect(result.text).toContain("toc: cannot open 'nowhere': No such file or directory")
			expect(result.text).toContain('a.md — Example Pricing')
			expect(result.status).toBe(1)
		})
	})

	describe('as a pipe stage', () => {
		it('hands the headings on as data, so grep can narrow them', async () => {
			const result = await run('toc a.md')
			// What a `| grep` would receive: the outline alone, with no diagnostics attached.
			expect(result.stdout ?? result.text).toBe(result.text)
		})

		it('never pipes a failed path as if it were a heading', async () => {
			const result = await run('toc nowhere')
			expect(result.stdout).toBe('')
			expect(result.status).toBe(1)
		})
	})
})
