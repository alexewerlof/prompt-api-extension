import { describe, expect, it } from 'vitest'
import { splitIntoSections } from './sections'

const markdown = [
	'Intro paragraph before any heading.',
	'',
	'# Pricing',
	'',
	'Starter costs 10 EUR per month.',
	'',
	'## Teams',
	'',
	'Teams costs 25 EUR per seat and adds audit logs.',
	'',
	'### Nested detail',
	'',
	'Annual billing saves 20 percent.',
].join('\n')

describe('splitIntoSections', () => {
	it('captures the intro and every heading in the outline', () => {
		const { outline, chunks } = splitIntoSections(markdown)
		expect(outline.map((entry) => entry.text)).toEqual(['Pricing', 'Teams', 'Nested detail'])
		expect(chunks[0]?.heading).toBe('Introduction')
		expect(chunks.map((chunk) => chunk.heading)).toContain('Teams')
	})

	it('does not include the heading line inside the chunk body', () => {
		const { chunks } = splitIntoSections(markdown)
		const teams = chunks.find((chunk) => chunk.heading === 'Teams')
		expect(teams?.text).toContain('25 EUR')
		expect(teams?.text.startsWith('##')).toBe(false)
	})

	it('returns one chunk for a page without headings', () => {
		const { outline, chunks } = splitIntoSections('Just a flat page of text.')
		expect(outline).toEqual([])
		expect(chunks).toHaveLength(1)
	})

	it('splits oversized sections into multiple chunks', () => {
		const long = `# Long\n\n${Array.from({ length: 80 }, () => 'A paragraph with quite a few words in it.').join('\n\n')}`
		const { chunks } = splitIntoSections(long)
		expect(chunks.length).toBeGreaterThan(1)
		for (const chunk of chunks) {
			expect(chunk.text.length).toBeLessThanOrEqual(2600)
		}
	})
})
