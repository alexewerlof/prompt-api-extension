import { describe, expect, it } from 'vitest'
import { documentKey, sameDocument } from './page-url'

describe('documentKey', () => {
	it('drops the fragment, because it never reaches the server', () => {
		expect(documentKey('https://example.com/docs#install')).toBe('https://example.com/docs')
	})

	it('treats a trailing slash as optional', () => {
		// The panel used to ignore it and the worker not, so one page was two documents.
		expect(documentKey('https://example.com/pricing/')).toBe(documentKey('https://example.com/pricing'))
	})

	it('keeps the query, which can name a different document', () => {
		expect(documentKey('https://example.com/search?q=one')).not.toBe(
			documentKey('https://example.com/search?q=two'),
		)
	})

	it('keeps the port, which is a different server', () => {
		expect(documentKey('https://example.com:8443/a')).not.toBe(documentKey('https://example.com/a'))
	})

	it('answers null for anything that is not an http(s) address', () => {
		expect(documentKey('chrome://settings')).toBeNull()
		expect(documentKey('about:blank')).toBeNull()
		expect(documentKey('not a url')).toBeNull()
		expect(documentKey(undefined)).toBeNull()
		expect(documentKey('')).toBeNull()
	})
})

describe('sameDocument', () => {
	it('matches two spellings of one page', () => {
		expect(sameDocument('https://example.com/pricing/', 'https://example.com/pricing#teams')).toBe(true)
	})

	it('refuses two pages of one site', () => {
		expect(sameDocument('https://example.com/pricing', 'https://example.com/system/cpu')).toBe(false)
	})

	it('matches identical strings even when they do not parse', () => {
		// `chrome.tabs` reports addresses `URL` may reject; the same string is still the same
		// address, and refusing it would paint a badge no evidence could correct.
		expect(sameDocument('view-source:example', 'view-source:example')).toBe(true)
	})

	it('never matches two unparseable strings that merely look alike', () => {
		// Otherwise a badge could claim a page is connected because two broken addresses agree.
		expect(sameDocument('not a url', 'not a url ')).toBe(false)
	})

	it('is false when either side is missing', () => {
		expect(sameDocument(undefined, 'https://example.com/')).toBe(false)
		expect(sameDocument('https://example.com/', undefined)).toBe(false)
	})
})
