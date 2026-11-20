// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_NAV_LINKS, collectNavigation } from './navigation'

const BASE = 'https://example.com/docs/page'

function nav(html: string, options: { selfUrl?: string } = {}) {
	document.documentElement.innerHTML = `<head></head><body>${html}</body>`
	return collectNavigation(document.body, { baseUrl: BASE, selfUrl: options.selfUrl ?? BASE })
}

afterEach(() => {
	document.body.innerHTML = ''
})

describe('collectNavigation', () => {
	it('reads the links a nav offers, with their titles', () => {
		const links = nav(`
			<nav>
				<a href="/docs/intro">Introduction</a>
				<a href="/docs/spec">Specification</a>
			</nav>
		`)
		expect(links).toEqual([
			{ title: 'Introduction', url: 'https://example.com/docs/intro' },
			{ title: 'Specification', url: 'https://example.com/docs/spec' },
		])
	})

	/**
	 * The reason this module exists: a dropdown's links are `display: none` until it opens,
	 * which is exactly what `isHidden` would throw away.
	 */
	it('keeps the links behind a closed dropdown', () => {
		const links = nav(`
			<header>
				<button aria-expanded="false">Menu</button>
				<div style="display: none">
					<a href="/docs/clients">Clients</a>
					<a href="/docs/validation">Validation</a>
				</div>
			</header>
		`)
		expect(links.map((link) => link.title)).toEqual(['Clients', 'Validation'])
	})

	it('keeps the links inside a closed details element', () => {
		const links = nav(`<details><summary>Chapters</summary><a href="/docs/one">One</a></details>`)
		expect(links.map((link) => link.title)).toEqual(['One'])
	})

	it('reads a sidebar that is only named in a class', () => {
		// `isBoilerplate` drops this for carrying links, which is right for content and wrong
		// for discovery — so a chrome-shaped block of links is read too.
		const links = nav(`
			<div class="sidebar">
				<a href="/docs/a">Alpha</a>
				<a href="/docs/b">Beta</a>
				<a href="/docs/c">Gamma</a>
			</div>
		`)
		expect(links.map((link) => link.title)).toEqual(['Alpha', 'Beta', 'Gamma'])
	})

	it('does not read a named block that is prose with a link in it', () => {
		const links = nav(`
			<div class="newsletter">
				<a href="/subscribe">Subscribe</a>
				<p>${'Our weekly letter about documentation, written by people who write docs. '.repeat(6)}</p>
			</div>
		`)
		expect(links).toEqual([])
	})

	it('names an icon link from what a screen reader would say', () => {
		const links = nav(`
			<nav>
				<a href="/docs/a"><img src="/i.png" alt="Home" /></a>
				<a href="/docs/b" aria-label="Search the docs"><span></span></a>
			</nav>
		`)
		expect(links.map((link) => link.title)).toEqual(['Home', 'Search the docs'])
	})

	it('takes the heading out of a card link rather than its timestamp and summary', () => {
		// A news card wraps a headline in an `<h2>` and surrounds it with its age and a
		// summary; the anchor's whole text is three different elements in a row.
		const links = nav(`
			<nav>
				<a href="/news/one">
					<div>12 hrs ago</div>
					<h2>UK to provide Ukraine with strike drones</h2>
					<p>The prime minister made the announcement at a meeting.</p>
				</a>
			</nav>
		`)
		expect(links.map((link) => link.title)).toEqual(['UK to provide Ukraine with strike drones'])
	})

	it('leaves out links that are actions on an account', () => {
		const links = nav(`
			<nav>
				<a href="/session?action=register">Register</a>
				<a href="/session">Sign In</a>
				<a href="/news">News</a>
			</nav>
		`)
		expect(links.map((link) => link.title)).toEqual(['News'])
	})

	it('skips a link whose only text is a glyph', () => {
		expect(nav('<nav><a href="/next">→</a><a href="/docs/a">Real</a></nav>')).toEqual([
			{ title: 'Real', url: 'https://example.com/docs/a' },
		])
	})

	it('skips a one-letter affordance like a navbox `v t e`', () => {
		expect(nav('<nav><a href="/v">v</a><a href="/t">t</a><a href="/e">e</a><a href="/go">Go</a></nav>')).toEqual([
			{ title: 'Go', url: 'https://example.com/go' },
		])
	})

	it('drops fragment links, because the outline owns those', () => {
		expect(nav('<nav><a href="#history">History</a><a href="/docs/a">Other page</a></nav>')).toEqual([
			{ title: 'Other page', url: 'https://example.com/docs/a' },
		])
	})

	it('drops the page itself and non-navigating schemes', () => {
		const links = nav(
			`
			<nav>
				<a href="/docs/page#top">This page</a>
				<a href="mailto:docs@example.com">Email us</a>
				<a href="javascript:void(0)">Click</a>
				<a href="/docs/elsewhere">Elsewhere</a>
			</nav>
		`,
			{ selfUrl: BASE },
		)
		expect(links).toEqual([{ title: 'Elsewhere', url: 'https://example.com/docs/elsewhere' }])
	})

	it('keeps a link once when two menus offer it', () => {
		const links = nav(`
			<nav><a href="/docs/a">Alpha</a></nav>
			<aside><a href="/docs/a">Alpha again</a><a href="/docs/b">Beta</a></aside>
		`)
		// One entry for `/docs/a`, whichever menu reached it first.
		expect(links.filter((link) => link.url.endsWith('/docs/a'))).toHaveLength(1)
		expect(links.map((link) => link.title)).toContain('Beta')
	})

	it('reads the content menus before the page frame', () => {
		// A site's utilities are in the frame and far outnumber the article's own menus, so
		// DOM order alone would let them win the cap.
		const links = nav(`
			<header><a href="/docs/first">From the frame</a></header>
			<main><nav><a href="/docs/second">From the article</a></nav></main>
		`)
		expect(links.map((link) => link.title)).toEqual(['From the article', 'From the frame'])
	})

	it('stops at the cap', () => {
		const menu = (name: string): string =>
			`<nav>${Array.from({ length: 16 }, (_, index) => `<a href="/${name}/${index}">${name} ${index}</a>`).join('')}</nav>`
		const links = nav(`${menu('a')}${menu('b')}${menu('c')}${menu('d')}${menu('e')}`)
		expect(links).toHaveLength(MAX_NAV_LINKS)
	})

	it('gives each menu a share, so one long list cannot take the whole budget', () => {
		// A Wikipedia article's language switcher: hundreds of links that say nothing about
		// the article, beside a three-link "See also" that says everything.
		const languages = Array.from(
			{ length: 300 },
			(_, index) => `<a href="https://${index}.example.org/x">Lang ${index}</a>`,
		).join('')
		const links = nav(`
			<main><nav><a href="/docs/arch">Arch bridge</a></nav></main>
			<nav>${languages}</nav>
		`)
		expect(links[0]?.title).toBe('Arch bridge')
		expect(links).toHaveLength(1 + 16)
	})
	it('has nothing to say about a page with no menus', () => {
		expect(nav('<main><p>A page with one <a href="/docs/x">link</a> in its prose.</p></main>')).toEqual([])
	})

	it('stops at the cap', () => {
		const many = Array.from(
			{ length: MAX_NAV_LINKS + 10 },
			(_, index) => `<a href="/p${index}">P${index}</a>`,
		).join('')
		expect(nav(`<nav>${many}</nav>`)).toHaveLength(16)
	})

	it('truncates a title too long to read', () => {
		const long = 'A very long menu label that goes on and on about what the page is, at some length'
		const links = nav(`<nav><a href="/docs/a">${long}</a></nav>`)
		expect(links[0]?.title.length).toBeLessThanOrEqual(80)
		expect(links[0]?.title.endsWith('…')).toBe(true)
	})
})
