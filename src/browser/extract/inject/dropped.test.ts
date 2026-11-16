// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createDropRecorder } from './dropped'

function element(html: string): Element {
	document.body.innerHTML = html
	const first = document.body.firstElementChild
	if (!first) throw new Error('the fixture has no element')
	return first
}

describe('createDropRecorder', () => {
	it('collects nothing when it is off', () => {
		// The whole point of the recorder being optional: a capture that is not debugging
		// pays nothing but the call.
		const recorder = createDropRecorder(false)
		recorder.record(element('<div id="x" class="y" role="search">gone</div>'), 'chrome')
		expect(recorder.entries()).toEqual([])
	})

	it('describes a dropped subtree', () => {
		const recorder = createDropRecorder(true)
		recorder.record(element('<div id="promo" class="banner" role="banner">Autumn sale</div>'), 'chrome')
		expect(recorder.entries()).toEqual([
			{
				tag: 'div',
				id: 'promo',
				className: 'banner',
				role: 'banner',
				chars: 'Autumn sale'.length,
				reason: 'chrome',
			},
		])
	})

	it('keeps every entry, in the order they went', () => {
		const recorder = createDropRecorder(true)
		recorder.record(element('<p>one</p>'), 'hidden')
		recorder.record(element('<script>two</script>'), 'tag')
		expect(recorder.entries().map((entry) => entry.reason)).toEqual(['hidden', 'tag'])
	})

	it('counts the trimmed text, so a padded block is not over-reported', () => {
		const recorder = createDropRecorder(true)
		recorder.record(element(`<div>${' '.repeat(50)}text${' '.repeat(50)}</div>`), 'hidden')
		expect(recorder.entries()[0]?.chars).toBe(4)
	})

	it('clips a long class list, which is noise on a page that generates names', () => {
		const recorder = createDropRecorder(true)
		recorder.record(element(`<div class="${'c'.repeat(200)}">x</div>`), 'hidden')
		expect(recorder.entries()[0]?.className.length).toBeLessThanOrEqual(60)
	})
})
