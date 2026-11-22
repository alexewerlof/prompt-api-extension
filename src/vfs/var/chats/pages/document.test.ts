import { describe, expect, it } from 'vitest'
import { parseFrontmatter } from '../../../../core/fs/frontmatter'
import type { PageSnapshot } from '../../../../core/types'
import { renderPageDocument } from './document'

function page(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
	return {
		id: 'page-1',
		conversationId: '7',
		handle: 'p1',
		url: 'https://example.com/pricing',
		title: 'Example Pricing',
		markdown: '# Example Pricing\n\nStarter costs 10 EUR.\n',
		outline: [{ id: 'h0', level: 1, text: 'Example Pricing', line: 0 }],
		chunks: [],
		capturedAt: Date.UTC(2026, 10, 6, 12, 40, 7),
		truncated: false,
		totalChars: 42,
		block: '## Page p1 — Example Pricing',
		representation: 'article',
		...overrides,
	}
}

describe('renderPageDocument', () => {
	it('states a capture’s provenance in frontmatter and keeps the markdown whole', () => {
		const { data, body } = parseFrontmatter(renderPageDocument(page()))
		expect(data.url).toBe('https://example.com/pricing')
		expect(data.page).toBe('p1')
		expect(data.captured).toBe('2026-11-06T12:40:07.000Z')
		expect(data.representation).toBe('article')
		expect(data.sections).toBe('1')
		expect(data.truncated).toBe('false')
		expect(body).toContain('Starter costs 10 EUR.')
	})

	it('dates a paste by when it arrived, and says nothing it does not know', () => {
		const { data, body } = parseFrontmatter(
			renderPageDocument(page({ kind: 'paste', url: undefined, title: 'build.log', handle: 'p1' })),
		)
		expect(data.pasted).toBe('2026-11-06T12:40:07.000Z')
		expect(data.url).toBeUndefined()
		expect(data.representation).toBeUndefined()
		expect(data.lines).toBe('4')
		expect(body).toContain('Starter costs 10 EUR.')
	})
})
