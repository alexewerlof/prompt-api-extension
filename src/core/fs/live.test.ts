import { describe, expect, it } from 'vitest'
import { LIVE_DIR } from './mounts'
import { isLivePath, liveFileName, livePath, liveTabPath, renderLiveDocument, renderLiveTabDocument } from './live'
import { parseFrontmatter } from './frontmatter'
import type { PageSnapshot } from '../types'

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

describe('live names', () => {
	it('names a page by its handle, so p1 is /live/p1.md', () => {
		expect(liveFileName('p1')).toBe('p1.md')
		expect(livePath('p1')).toBe(`${LIVE_DIR}/p1.md`)
	})

	it('names the page on screen tab.md, which is not a handle', () => {
		expect(liveTabPath()).toBe(`${LIVE_DIR}/tab.md`)
	})
})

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

describe('isLivePath', () => {
	it('accepts the two names a note may carry and nothing else', () => {
		expect(isLivePath('/live/p1.md')).toBe(true)
		expect(isLivePath('/live/p12.md')).toBe(true)
		expect(isLivePath('/live/tab.md')).toBe(true)
		// A note is replayed for the rest of the chat, so a path it does not own is a way to
		// read anything on the tree.
		expect(isLivePath('/live/../etc/passwd')).toBe(false)
		expect(isLivePath('/etc/passwd')).toBe(false)
		expect(isLivePath('/live/p.md')).toBe(false)
		expect(isLivePath('/live/notes.md')).toBe(false)
	})
})
