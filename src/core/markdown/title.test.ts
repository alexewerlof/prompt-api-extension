import { describe, expect, it } from 'vitest'
import { parseHeadings } from './headings'
import { withTitle } from './title'

/** The headings a result would print, in order, as `# text`. */
function outline(markdown: string): string[] {
	return parseHeadings(markdown).map((entry) => `${'#'.repeat(entry.level)} ${entry.text}`)
}

describe('withTitle', () => {
	it('puts the title back on a document that has no heading for it', () => {
		const markdown = '## A personal story\n\nThe text.\n\n## Part 1\n\nMore text.'
		expect(withTitle(markdown, 'AI Systems Engineering Patterns | Alex Ewerlöf')).toBe(
			'# AI Systems Engineering Patterns | Alex Ewerlöf\n\n## A personal story\n\nThe text.\n\n## Part 1\n\nMore text.',
		)
		expect(outline(withTitle(markdown, 'AI Systems Engineering Patterns | Alex Ewerlöf'))[0]).toBe(
			'# AI Systems Engineering Patterns | Alex Ewerlöf',
		)
	})

	it('prefers the page’s own cleaner heading over the tab title', () => {
		// A tab's title carries the site's name; the `<h1>` does not.
		const markdown = '# Pricing\n\nThe plans.\n\n## Teams\n\nShared workspaces.'
		const titled = withTitle(markdown, 'Pricing | Acme')
		expect(titled.startsWith('# Pricing\n\n')).toBe(true)
		expect(titled).not.toContain('Acme')
		expect(outline(titled)).toEqual(['# Pricing', '## Teams'])
	})

	it('prefers the page’s heading when the site name follows an em dash', () => {
		// `Retries — Service handbook`: the longest segment is the site's name, so matching
		// the longest one would print the whole tab title *and* keep the `<h1>`, giving the
		// document two top-level headings.
		const titled = withTitle('# Retries\n\nTry again later.', 'Retries — Service handbook')
		expect(outline(titled)).toEqual(['# Retries'])
	})

	it('collapses a heading that repeats above every section', () => {
		const markdown = [
			'# Pricing',
			'## Starter',
			'One seat.',
			'# Pricing',
			'## Teams',
			'Shared workspaces.',
			'# Pricing',
			'## Enterprise',
			'Everything.',
		].join('\n')
		const titled = withTitle(markdown, 'Pricing | Acme')
		expect(outline(titled)).toEqual(['# Pricing', '## Starter', '## Teams', '## Enterprise'])
	})

	it('is idempotent', () => {
		const once = withTitle('## A section\n\nText.', 'Workshop notes | Acme')
		expect(withTitle(once, 'Workshop notes | Acme')).toBe(once)
	})

	it('does not mistake a one-word section for the title', () => {
		// `## AI` in a page about AI is a section, not a title: a single short segment is not
		// enough evidence to stand in for the page's name.
		const titled = withTitle('## AI\n\nText.\n\n## Robots\n\nMore.', 'AI | Acme')
		expect(outline(titled)).toEqual(['# AI | Acme', '## AI', '## Robots'])
	})

	it('promotes the first line of a plain-text capture instead of duplicating it', () => {
		const text = 'Workshop notebook\n\nWhat to write down\n\nEvery workshop has one.'
		expect(withTitle(text, 'Workshop notebook — Workshop Supply')).toBe(
			'# Workshop notebook\n\nWhat to write down\n\nEvery workshop has one.',
		)
	})

	it('leaves an empty document alone', () => {
		expect(withTitle('   ', 'Pricing')).toBe('')
	})

	it('adds the title when the document is a single section with no name', () => {
		expect(withTitle('Just one paragraph.', 'Pricing | Acme')).toBe('# Pricing | Acme\n\nJust one paragraph.')
	})
})
