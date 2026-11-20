// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_IMAGES, cleanMarkup } from './clean-markup'
import type { DropReason } from './types'

const BASE = 'https://example.com/docs/page'

function clean(
	html: string,
	options: { maxHtmlChars?: number; record?: (el: Element, reason: DropReason) => void } = {},
) {
	document.documentElement.innerHTML = `<head></head><body>${html}</body>`
	const body = document.body
	return cleanMarkup(body, {
		baseUrl: BASE,
		maxHtmlChars: options.maxHtmlChars ?? 1_500_000,
		...(options.record ? { record: options.record } : {}),
	})
}

afterEach(() => {
	document.body.innerHTML = ''
	Reflect.deleteProperty(Element.prototype, 'checkVisibility')
})

describe('cleanMarkup', () => {
	it('keeps the content and drops the script and style machinery', () => {
		const { html, truncated } = clean(
			'<article><h1>Pricing</h1><p>Starter costs 10 EUR.</p><script>track()</script><style>.a{}</style></article>',
		)
		expect(html).toContain('Starter costs 10 EUR.')
		expect(html).not.toContain('track()')
		expect(html).not.toContain('.a{}')
		expect(truncated).toBe(false)
	})

	it('drops navigation and form controls but keeps the prose around them', () => {
		const { html } = clean(
			'<nav><a href="/x">Nav</a></nav><article><form><button>Buy</button></form><p>Body text</p></article>',
		)
		expect(html).not.toMatch(/<nav/i)
		expect(html).not.toMatch(/<form/i)
		expect(html).not.toMatch(/<button/i)
		expect(html).toContain('Body text')
	})

	/**
	 * The hints that name a banner live in `class`/`id`, which the clone never carries — so
	 * chrome has to be judged on the live element, or the hint list is dead code and a cookie
	 * bar reaches the model.
	 */
	it('drops page chrome named by class or id, but not a wrapper around real prose', () => {
		const { html } = clean(`
			<div class="cookie-banner"><p>We use cookies. Accept?</p></div>
			<div id="sidebar-layout">
				<h2>Related notes</h2><p>Short teaser.</p>
			</div>
			<div class="sidebar-layout">
				${'<p>A long paragraph of the article that happens to sit inside a wrapper called a sidebar.</p>'.repeat(12)}
			</div>
		`)
		expect(html).not.toContain('We use cookies')
		expect(html).not.toContain('Short teaser')
		expect(html).toContain('A long paragraph of the article')
	})

	it('reports chrome as chrome, not as a hidden node', () => {
		const reasons: DropReason[] = []
		clean('<div class="newsletter-signup"><p>Subscribe</p></div><p>Body</p>', {
			record: (_element, reason) => reasons.push(reason),
		})
		expect(reasons).toContain('chrome')
	})

	it('drops hidden nodes by attribute and by inline style', () => {
		const { html } = clean(`
			<article>
				<p>Visible text</p>
				<div hidden>hidden-attribute-marker</div>
				<div aria-hidden="true">aria-hidden-marker</div>
				<div style="display: none">display-none-marker</div>
				<div style="visibility: hidden">visibility-marker</div>
			</article>
		`)
		expect(html).toContain('Visible text')
		expect(html).not.toContain('hidden-attribute-marker')
		expect(html).not.toContain('aria-hidden-marker')
		expect(html).not.toContain('display-none-marker')
		expect(html).not.toContain('visibility-marker')
	})

	it('reports what it dropped, and why', () => {
		const reasons: string[] = []
		clean('<div role="navigation"><a href="/x">Nav</a></div><div hidden>gone</div><article><p>kept</p></article>', {
			record: (_element, reason) => reasons.push(reason),
		})
		expect(reasons).toContain('chrome')
		expect(reasons).toContain('hidden')
	})

	it('records nothing when nobody is listening', () => {
		// The debug report must not cost anything when it is off.
		expect(() => clean('<div hidden>gone</div><p>kept</p>')).not.toThrow()
	})

	it('makes links and image sources absolute', () => {
		const { html } = clean('<article><a href="/next">Read more</a><img src="/chart.png" alt="Chart"></article>')
		expect(html).toContain('href="https://example.com/next"')
		expect(html).toContain('src="https://example.com/chart.png"')
	})

	it('keeps alt text and drops an image that has none', () => {
		const { html } = clean('<article><img src="/a.png" alt="Chart"><img src="/b.png"></article>')
		expect(html).toContain('alt="Chart"')
		expect(html).not.toContain('/b.png')
	})

	it('stops collecting images once the payload is mostly URLs', () => {
		const images = Array.from(
			{ length: MAX_IMAGES + 5 },
			(_, index) => `<img src="/i${index}.png" alt="i${index}">`,
		)
		const { html } = clean(`<article>${images.join('')}</article>`)
		const kept = (html.match(/<img/g) ?? []).length
		expect(kept).toBe(MAX_IMAGES)
	})

	it('keeps code language classes and table structure', () => {
		const { html } = clean(
			'<article><pre><code class="language-js">const x = 1</code></pre><table><thead><tr><th>Plan</th></tr></thead><tbody><tr><td>Starter</td></tr></tbody></table></article>',
		)
		expect(html).toContain('class="language-js"')
		expect(html).toContain('<th>Plan</th>')
		expect(html).toContain('<td>Starter</td>')
	})

	it('strips every attribute the reader does not need', () => {
		const { html } = clean(
			'<article><p id="x" class="y" data-track="z" style="color:red" onclick="evil()">Text</p></article>',
		)
		expect(html).toBe('<article><p>Text</p></article>')
	})

	it('flattens open shadow roots into the content', () => {
		document.documentElement.innerHTML =
			'<head></head><body><article><div id="host"></div><p>Light text</p></article></body>'
		document.getElementById('host')!.attachShadow({ mode: 'open' }).innerHTML = '<p>shadow-content-text</p>'
		const { html } = cleanMarkup(document.body, { baseUrl: BASE, maxHtmlChars: 1_500_000 })
		expect(html).toContain('shadow-content-text')
		expect(html).toContain('Light text')
	})

	it('skips a frame it cannot read instead of failing the page', () => {
		// A cross-origin frame, or jsdom's inability to load one. Either way the outer page
		// is still captured.
		document.documentElement.innerHTML =
			'<head></head><body><article><p>Outer</p><iframe src="https://other.example/x"></iframe></article></body>'
		const { html } = cleanMarkup(document.body, { baseUrl: BASE, maxHtmlChars: 1_500_000 })
		expect(html).toContain('Outer')
		expect(html).not.toMatch(/<iframe/i)
	})

	it('prunes the containers removal empties, however deep', () => {
		const { html } = clean('<article><div><span></span></div><div><div><em></em></div></div><p>Real</p></article>')
		expect(html).toBe('<article><p>Real</p></article>')
	})

	it('keeps the tags that mean something with no text at all', () => {
		const { html } = clean(
			'<article><p>One<br>Two</p><hr><table><tbody><tr><td></td></tr></tbody></table></article>',
		)
		expect(html).toContain('<br>')
		expect(html).toContain('<hr>')
	})

	it('caps the markup and says it did', () => {
		const { html, truncated } = clean(`<article><p>${'word '.repeat(5000)}</p></article>`, { maxHtmlChars: 500 })
		expect(truncated).toBe(true)
		expect(html.length).toBe(500)
	})

	it('cleans any container, not only a body', () => {
		document.documentElement.innerHTML =
			'<head></head><body><div id="part"><p>Kept</p><script>x()</script></div></body>'
		const part = document.getElementById('part')!
		const { html } = cleanMarkup(part, { baseUrl: BASE, maxHtmlChars: 1000 })
		expect(html).toBe('<p>Kept</p>')
	})
})
