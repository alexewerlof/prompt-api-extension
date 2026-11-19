import { describe, expect, it } from 'vitest'
import type { PageSnapshot } from '../types'
import {
	attachmentPath,
	attachmentSegments,
	captureStamp,
	librarySegments,
	pageFileSegments,
	pageFilePath,
} from './library'

/**
 * A capture is named by the address it came from, so the name is a pure function of the record.
 *
 * The stamp is built from a local `Date`, so these expectations hold in any time zone; the one
 * rule that matters is that two captures of one page differ only by it.
 */
const AT = new Date(2026, 10, 19, 12, 40, 7).getTime()
const STAMP = '20261119-124007'

function page(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
	return {
		id: 'page_1',
		conversationId: 'c1',
		handle: 'p1',
		url: 'https://example.com/pricing',
		title: 'Example Pricing',
		markdown: '# Pricing\n',
		outline: [],
		chunks: [],
		capturedAt: AT,
		truncated: false,
		totalChars: 11,
		block: '## Page p1 — Example Pricing',
		...overrides,
	}
}

describe('pageFileSegments', () => {
	it('is the host, then the URL path, then the file', () => {
		expect(pageFileSegments('https://blog.alexewerlof.com/p/ai-systems-engineering-patterns', 'T', AT)).toEqual([
			'blog.alexewerlof.com',
			'p',
			`ai-systems-engineering-patterns-${STAMP}.md`,
		])
	})

	it('drops the query and the fragment, which name a variant and not another document', () => {
		const url =
			'https://blog.alexewerlof.com/p/ai-systems-engineering-patterns?utm_campaign=post-expanded-share&utm_medium=web#comments'
		expect(pageFileSegments(url, 'T', AT)).toEqual([
			'blog.alexewerlof.com',
			'p',
			`ai-systems-engineering-patterns-${STAMP}.md`,
		])
	})

	it('turns a page file type into the markdown the document actually is', () => {
		expect(pageFileSegments('https://example.com/docs/guide.html', 'T', AT)).toEqual([
			'example.com',
			'docs',
			`guide-${STAMP}.md`,
		])
	})

	it('names a site root index, the name a web server gives it', () => {
		expect(pageFileSegments('https://example.com/', 'Home', AT)).toEqual(['example.com', `index-${STAMP}.md`])
		expect(pageFileSegments('https://example.com', 'Home', AT)).toEqual(['example.com', `index-${STAMP}.md`])
	})

	it('keeps a non-default port, because another port is another site', () => {
		expect(pageFileSegments('http://localhost:8080/docs', 'Docs', AT)).toEqual([
			'localhost-8080',
			'docs' + `-${STAMP}.md`,
		])
	})

	it('reads a percent-encoded segment as the page’s own text', () => {
		expect(pageFileSegments('https://example.com/caf%C3%A9/menu', 'Menu', AT)).toEqual([
			'example.com',
			'caf',
			`menu-${STAMP}.md`,
		])
	})

	it('keeps dots and dashes but never a leading one, because a dot entry is hidden', () => {
		expect(pageFileSegments('https://example.com/v1.2/release-notes', 'Notes', AT)).toEqual([
			'example.com',
			'v1.2',
			`release-notes-${STAMP}.md`,
		])
		expect(pageFileSegments('https://example.com/../etc/passwd', 'T', AT)).toEqual([
			'example.com',
			'etc',
			`passwd-${STAMP}.md`,
		])
	})

	it('names a malformed address after its title rather than inventing a host', () => {
		expect(pageFileSegments('not a url', 'Release notes', AT)).toEqual(['page', `release-notes-${STAMP}.md`])
	})

	it('keeps the deepest segments when an address is too deep for the tree', () => {
		const deep = `https://example.com/${Array.from({ length: 40 }, (_, index) => `s${index}`).join('/')}`
		const segments = pageFileSegments(deep, 'T', AT)
		expect(segments[0]).toBe('example.com')
		expect(segments.length).toBeLessThanOrEqual(24)
		expect(segments.at(-1)).toBe(`s39-${STAMP}.md`)
		expect(segments).toContain('s17')
		expect(segments).not.toContain('s16')
	})

	it('gives two captures of one page two names that differ only by the stamp', () => {
		const first = pageFileSegments('https://example.com/pricing', 'T', AT)
		const second = pageFileSegments('https://example.com/pricing', 'T', AT + 1000)
		expect(first.slice(0, -1)).toEqual(second.slice(0, -1))
		expect(first.at(-1)).toContain(captureStamp(AT))
		expect(second.at(-1)).toBe(`pricing-${captureStamp(AT + 1000)}.md`)
	})
})

describe('pageFilePath', () => {
	it('is the capture’s path inside its chat', () => {
		expect(pageFilePath(page())).toBe(`pages/example.com/pricing-${STAMP}.md`)
	})
})

describe('attachmentPath', () => {
	it('prefers the path a record already carries, so a frozen block keeps naming it', () => {
		expect(attachmentPath(page({ filePath: 'pages/kept/from-then.md' }))).toBe('pages/kept/from-then.md')
	})

	it('names a paste by its stamp and title', () => {
		expect(attachmentPath(page({ kind: 'paste', url: '', title: 'Error log' }))).toBe(
			`pastes/${STAMP}-error-log.md`,
		)
	})
})

describe('attachmentSegments', () => {
	it('splits the path for a projection that renders its directories', () => {
		expect(attachmentSegments(page())).toEqual(['pages', 'example.com', `pricing-${STAMP}.md`])
	})
})

describe('librarySegments', () => {
	it('is the chat path without the chat’s own pages directory', () => {
		expect(librarySegments(page())).toEqual(['example.com', `pricing-${STAMP}.md`])
	})
})
