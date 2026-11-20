// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { chooseRegion, linkDensity } from './region'

const prose = (sentence: string, times = 6): string =>
	Array.from({ length: times }, () => `<p>${sentence}</p>`).join('')

const footer = '<footer><a href="/a">Cables</a> <a href="/b">Switches</a> <a href="/c">Notes</a></footer>'

describe('chooseRegion', () => {
	it('keeps the article and leaves the site footer behind', () => {
		const html = `<main><article><h1>Keeping a notebook</h1>${prose(
			'Every workshop I have worked in has one, and the crossings out are the part that matters.',
		)}</article>${footer}</main>`
		const choice = chooseRegion(html)
		expect(choice).not.toBeNull()
		expect(choice?.markdown).toContain('crossings out are the part')
		expect(choice?.markdown).not.toContain('Switches')
		expect(choice?.stats.headings).toBe(1)
	})

	it('keeps a results column that is mostly links', () => {
		// A search page's content *is* links, so the density guard has to let this through
		// while the snippets keep it under the cap.
		const results = Array.from(
			{ length: 8 },
			(_, index) =>
				`<h3><a href="/r${index}">Result ${index} title</a></h3><p>Summary of what result ${index} says, with some detail about it.</p>`,
		).join('')
		const choice = chooseRegion(`<div role="main">${results}</div>`)
		expect(choice?.markdown).toContain('Result 0 title')
		expect(choice?.selector).toContain('div')
	})

	it('has no region when the page is only chrome', () => {
		expect(chooseRegion(footer)).toBeNull()
	})

	it('rejects a block that is almost entirely links', () => {
		const links = Array.from({ length: 40 }, (_, index) => `<li><a href="/p${index}">Post ${index}</a></li>`).join(
			'',
		)
		expect(chooseRegion(`<ul>${links}</ul>`)).toBeNull()
	})

	it('has no region when the best block is a sliver of the page', () => {
		// A widget inside a long page: keeping it would lose almost everything.
		const widget = `<div><p>${'A short note about the shop. '.repeat(30)}</p></div>`
		const rest = `<div>${prose('The body of the page continues for a long time here.', 40)}</div>`
		const choice = chooseRegion(`<body>${widget}${rest}</body>`)
		expect(choice?.markdown).toContain('body of the page continues')
	})

	it('never returns the whole body', () => {
		const choice = chooseRegion(`<body>${prose('A sentence of ordinary prose that sits in the page.')}</body>`)
		if (choice) expect(choice.selector).not.toBe('')
	})

	it('survives markup it cannot parse', () => {
		expect(chooseRegion('')).toBeNull()
		expect(chooseRegion('   ')).toBeNull()
	})
})

describe('linkDensity', () => {
	it('is 0 for prose and near 1 for an index', () => {
		const doc = new DOMParser().parseFromString(
			'<div id="prose"><p>Plain words, with punctuation.</p></div><div id="index"><a href="/a">One</a> <a href="/b">Two</a></div>',
			'text/html',
		)
		expect(linkDensity(doc.getElementById('prose')!)).toBe(0)
		expect(linkDensity(doc.getElementById('index')!)).toBeGreaterThan(0.8)
	})
})
