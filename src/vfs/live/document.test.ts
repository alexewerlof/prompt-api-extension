import { describe, expect, it } from 'vitest'
import { parseFrontmatter } from '../../core/fs/frontmatter'
import type { PageSnapshot } from '../../core/types'
import { renderLiveDocument, renderLiveTabDocument } from './document'

function page(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
	return {
		id: 'page-1',
		conversationId: '7',
		handle: 'p1',
		url: 'https://example.com/pricing',
		title: 'Example Pricing',
		markdown: '# Example Pricing\n\nStarter costs 10 EUR.\n',
		outline: [],
		chunks: [],
		capturedAt: Date.UTC(2026, 10, 6, 12, 40, 7),
		truncated: false,
		totalChars: 42,
		block: '## Page p1 — Example Pricing',
		...overrides,
	}
}

describe('renderLiveDocument', () => {
	it('stamps a live read with the moment it was read', () => {
		const text = renderLiveDocument(page(), {
			markdown: '# Example Pricing\n\nTeams costs 25 EUR.\n',
			readAt: Date.UTC(2026, 10, 21, 9, 0, 0),
		})
		const { data, body } = parseFrontmatter(text)
		expect(data.live).toBe('true')
		expect(data.read).toBe('2026-11-21T09:00:00.000Z')
		// The capture stays stated, so a reader can tell how old the record is.
		expect(data.captured).toBe('2026-11-06T12:40:07.000Z')
		expect(data.page).toBe('p1')
		expect(body).toContain('Teams costs 25 EUR.')
	})

	it('falls back to the capture, and says so, when the page is gone', () => {
		// A tool call can land a moment after the tab closed. Handing back the capture with the
		// reason is more useful than handlng back nothing, and `live: false` is what stops it
		// being mistaken for today's page.
		const text = renderLiveDocument(page(), null)
		const { data, body } = parseFrontmatter(text)
		expect(data.live).toBe('false')
		expect(data.read).toBeUndefined()
		expect(body).toContain('not the page as it is now')
		expect(body).toContain('Starter costs 10 EUR.')
	})
})

describe('renderLiveTabDocument', () => {
	const tab = { url: 'https://example.com/cpu', title: 'system.cpu' }

	it('names the address the reader is on, not the one the chat captured', () => {
		// Following a link inside a site is a different document, so the file says which one it
		// is; a body under the old address would be a wrong answer nobody could see.
		const { data, body } = parseFrontmatter(
			renderLiveTabDocument(tab, { markdown: '# cpu\n\n32 cores.\n', title: 'system.cpu', readAt: 1 }),
		)
		expect(data.url).toBe('https://example.com/cpu')
		expect(data.live).toBe('true')
		expect(body).toContain('32 cores.')
	})

	it('says the page is not connected rather than serving a stale one', () => {
		// There is no capture behind this name, so the only honest body is the reason.
		const { data, body } = parseFrontmatter(renderLiveTabDocument(tab, null))
		expect(data.live).toBe('false')
		expect(body).toContain('not connected')
		expect(body).not.toContain('32 cores')
	})
})
