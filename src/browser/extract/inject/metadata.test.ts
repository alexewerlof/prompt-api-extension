// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { absoluteUrl, readMetadata } from './metadata'

describe('absoluteUrl', () => {
	it('resolves a page-relative address against the document base', () => {
		expect(absoluteUrl('/pricing', 'https://example.com/docs/page')).toBe('https://example.com/pricing')
		expect(absoluteUrl('next', 'https://example.com/docs/page')).toBe('https://example.com/docs/next')
	})

	it('leaves an absolute address alone', () => {
		expect(absoluteUrl('https://other.example/x', 'https://example.com/')).toBe('https://other.example/x')
	})

	it('returns an empty value untouched', () => {
		expect(absoluteUrl('', 'https://example.com/')).toBe('')
	})

	it('returns an unparseable value rather than dropping it', () => {
		// A link that reads oddly still beats a link that vanished from the capture.
		expect(absoluteUrl('http://[', 'not a base')).toBe('http://[')
	})
})

describe('readMetadata', () => {
	function setup(html: string): void {
		document.head.innerHTML = `
			<title>Fixture Title</title>
			<meta name="description" content="Fixture description">
			<meta name="author" content="Ada Lovelace">
			<meta property="article:published_time" content="2026-01-02">
			<link rel="canonical" href="/canonical">
			<link rel="icon" href="/favicon.ico">
		`
		document.body.innerHTML = html
		document.documentElement.lang = 'en-GB'
	}

	it('reads the identity of the page', () => {
		setup('<p>x</p>')
		const meta = readMetadata(document)
		expect(meta.title).toBe('Fixture Title')
		expect(meta.description).toBe('Fixture description')
		expect(meta.byline).toBe('Ada Lovelace')
		expect(meta.publishedTime).toBe('2026-01-02')
		expect(meta.lang).toBe('en-GB')
	})

	it('makes the canonical address and the icon absolute', () => {
		setup('<p>x</p>')
		const meta = readMetadata(document)
		expect(meta.canonicalUrl).toMatch(/\/canonical$/)
		expect(meta.faviconUrl).toMatch(/\/favicon\.ico$/)
		expect(meta.canonicalUrl.startsWith('http')).toBe(true)
	})

	it('falls back through the social descriptions', () => {
		document.head.innerHTML = `<title>T</title><meta property="og:description" content="From og">`
		document.body.innerHTML = '<p>x</p>'
		expect(readMetadata(document).description).toBe('From og')

		document.head.innerHTML = `<title>T</title><meta name="twitter:description" content="From twitter">`
		expect(readMetadata(document).description).toBe('From twitter')

		document.head.innerHTML = `<title>T</title>`
		expect(readMetadata(document).description).toBe('')
	})

	it('reports an empty selection when nothing is selected', () => {
		setup('<p>Body</p>')
		expect(readMetadata(document).selection).toBe('')
	})

	it('never throws on a page with no head', () => {
		document.documentElement.innerHTML = '<body><p>only a body</p></body>'
		expect(() => readMetadata(document)).not.toThrow()
	})
})
