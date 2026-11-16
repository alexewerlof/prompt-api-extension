// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { NON_CONTENT_TAGS, isBoilerplate, isRemovedTag } from './boilerplate'

function element(html: string): Element {
	document.body.innerHTML = html
	const first = document.body.firstElementChild
	if (!first) throw new Error('the fixture has no element')
	return first
}

describe('removed tags', () => {
	it('drops the tags that never carry prose', () => {
		for (const tag of ['script', 'style', 'noscript', 'form', 'button', 'input', 'nav', 'aside']) {
			expect(isRemovedTag(tag)).toBe(true)
		}
	})

	it('keeps the tags that carry it', () => {
		for (const tag of ['p', 'article', 'h1', 'li', 'table', 'code', 'header', 'footer']) {
			expect(isRemovedTag(tag)).toBe(false)
		}
		// `header`/`footer` are deliberately absent from the list: inside an article they
		// often hold the title and byline.
		expect(NON_CONTENT_TAGS.has('header')).toBe(false)
		expect(NON_CONTENT_TAGS.has('footer')).toBe(false)
	})
})

describe('isBoilerplate', () => {
	it('drops a block by its role', () => {
		for (const role of ['navigation', 'banner', 'contentinfo', 'complementary', 'search']) {
			expect(isBoilerplate(element(`<div role="${role}"><a href="/x">a</a></div>`))).toBe(true)
		}
	})

	it('drops a small block whose name says it is chrome', () => {
		expect(isBoilerplate(element('<div class="cookie-consent">We use cookies.</div>'))).toBe(true)
		expect(isBoilerplate(element('<div id="newsletter-signup">Subscribe</div>'))).toBe(true)
	})

	it('keeps a big block with that name, because it is probably content', () => {
		const body = '<p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p>'
		expect(isBoilerplate(element(`<div class="share">${body}</div>`))).toBe(false)
	})

	it('keeps a long block with that name', () => {
		const text = 'A sentence about sharing a workshop with somebody else. '.repeat(20)
		expect(isBoilerplate(element(`<div class="share">${text}</div>`))).toBe(false)
	})

	it('keeps a block with an ordinary name', () => {
		expect(isBoilerplate(element('<div class="product-summary"><p>Text</p></div>'))).toBe(false)
	})

	it('sees the name in the aria-label as well', () => {
		expect(isBoilerplate(element('<div aria-label="Cookie settings">Text</div>'))).toBe(true)
	})
})
