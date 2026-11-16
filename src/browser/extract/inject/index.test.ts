// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_TEXT_CHARS, extractPageInPageContext } from './index'

/**
 * The orchestration: what the injected function promises as a whole.
 *
 * The parts are tested where they live — `metadata`, `visibility`, `boilerplate`,
 * `clean-markup`, `accessibility` and `dropped` each own their rules — so this file only
 * covers what composing them decides: the shape of a result, the selection shortcut, the
 * failure path and the debug flag.
 */
function setup(html: string): void {
	document.documentElement.innerHTML = `<head><title>Fixture Title</title></head><body>${html}</body>`
}

/**
 * jsdom has no `innerText`, which is the page's own text in a real browser. Defining it is
 * the difference between testing the fallback and testing an empty string.
 */
function stubInnerText(text: string): void {
	Object.defineProperty(document.body, 'innerText', { configurable: true, value: text })
}

beforeEach(() => {
	setup('<p>default</p>')
})

describe('extractPageInPageContext', () => {
	it('returns every field of a result', () => {
		setup('<article><h1>Pricing</h1><p>Starter costs 10 EUR.</p><button>Buy</button></article>')
		stubInnerText('Starter costs 10 EUR. Buy')
		const result = extractPageInPageContext({ mode: 'page' })
		expect(result.title).toBe('Fixture Title')
		expect(result.html).toContain('Starter costs 10 EUR.')
		expect(result.text).toBe('Starter costs 10 EUR. Buy')
		expect(result.aria).toContain('button "Buy"')
		expect(result.truncated).toBe(false)
		// The control count is what tells the pipeline this page is app-shaped.
		expect(result.controls).toBeGreaterThanOrEqual(1)
		expect(result.error).toBeUndefined()
		expect(result.debug).toBeUndefined()
	})

	it('returns only metadata in selection mode', () => {
		setup('<article><p>Selected body</p></article>')
		const result = extractPageInPageContext({ mode: 'selection' })
		expect(result.title).toBe('Fixture Title')
		expect(result.html).toBe('')
		expect(result.aria).toBe('')
		expect(result.text).toBe('')
	})

	it('honours the HTML cap and flags it', () => {
		setup(`<article><p>${'word '.repeat(5000)}</p></article>`)
		const result = extractPageInPageContext({ mode: 'page', maxHtmlChars: 500 })
		expect(result.truncated).toBe(true)
		expect(result.html.length).toBe(500)
	})

	it('caps the page text it keeps as a fallback', () => {
		setup('<article><p>long</p></article>')
		stubInnerText('word '.repeat(MAX_TEXT_CHARS))
		const result = extractPageInPageContext({ mode: 'page' })
		expect(result.text.length).toBe(MAX_TEXT_CHARS)
	})

	it('collects the drop report only when it was asked for', () => {
		setup('<div role="navigation"><a href="/x">Nav</a></div><article><p>Kept</p></article>')
		const quiet = extractPageInPageContext({ mode: 'page' })
		expect(quiet.debug).toBeUndefined()

		const loud = extractPageInPageContext({ mode: 'page', debug: true })
		expect(loud.debug?.some((entry) => entry.reason === 'chrome')).toBe(true)
	})

	it('reports a page with no body instead of throwing', () => {
		// A parsed document always has a body, so the honest fixture is one that lost it.
		document.documentElement.removeChild(document.body)
		const result = extractPageInPageContext({ mode: 'page' })
		expect(result.error).toBe('The page has no body element.')
		expect(result.title).toBe('Fixture Title')
	})

	it('reports a failed extraction instead of throwing', () => {
		// A page that fights `querySelector` is the closest a DOM gets to a hostile page.
		const original = document.querySelector
		document.querySelector = () => {
			throw new Error('the page does not allow this')
		}
		try {
			const result = extractPageInPageContext({ mode: 'page' })
			expect(result.error).toBe('the page does not allow this')
			// The identity of the page is still reported, because it is read outside the walk.
			expect(result.title).toBe('Fixture Title')
		} finally {
			document.querySelector = original
		}
	})
})
