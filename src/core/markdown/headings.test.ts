import { describe, expect, it } from 'vitest'
import { parseHeadings } from './headings'

describe('parseHeadings', () => {
	it('reads the level, the text and the 0-based line of every heading', () => {
		const headings = parseHeadings('# One\ntext\n## Two\n### Three\n')
		expect(headings).toEqual([
			{ level: 1, text: 'One', line: 0 },
			{ level: 2, text: 'Two', line: 2 },
			{ level: 3, text: 'Three', line: 3 },
		])
	})

	it('does not read a comment inside a fenced block as a heading', () => {
		// The one case a `#` scan gets wrong, and the reason this uses the parser the capture
		// pipeline already uses: a page of code samples would otherwise be all sections.
		const markdown = '# Real\n\n```bash\n# not a heading\necho hi\n```\n\n## Also real\n'
		expect(parseHeadings(markdown).map((heading) => heading.text)).toEqual(['Real', 'Also real'])
	})

	it('counts a setext heading, which is why the frontmatter cannot be parsed as text', () => {
		// `word: value` followed by `---` is a level-2 heading to CommonMark. A capture whose
		// frontmatter is parsed together with its body reports a section nobody wrote.
		expect(parseHeadings('Title\n=====\n\nSub\n---\n')).toEqual([
			{ level: 1, text: 'Title', line: 0 },
			{ level: 2, text: 'Sub', line: 3 },
		])
	})

	it('is empty for a document with no headings', () => {
		expect(parseHeadings('just prose\n\nand more\n')).toEqual([])
	})

	it('trims the heading text, so matching it does not depend on spacing', () => {
		expect(parseHeadings('##   Padded   \n')[0]?.text).toBe('Padded')
	})
})
