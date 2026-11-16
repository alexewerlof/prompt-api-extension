// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { computedDisplay, isHidden } from './visibility'

/** Put one element in the document and hand it back. */
function element(html: string): Element {
	document.body.innerHTML = html
	const first = document.body.firstElementChild
	if (!first) throw new Error('the fixture has no element')
	return first
}

/** Chromium's rule, which jsdom does not implement at all. */
function stubCheckVisibility(): void {
	Reflect.set(Element.prototype, 'checkVisibility', function (this: Element, options?: object) {
		const view = this.ownerDocument.defaultView
		if (!options || !view) return true
		if (view.getComputedStyle(this).display === 'none') return false
		return view.getComputedStyle(this).display !== 'contents'
	})
}

afterEach(() => {
	Reflect.deleteProperty(Element.prototype, 'checkVisibility')
	document.body.innerHTML = ''
})

describe('isHidden', () => {
	it('sees the attributes that prove it', () => {
		expect(isHidden(element('<div hidden>x</div>'))).toBe(true)
		expect(isHidden(element('<div aria-hidden="true">x</div>'))).toBe(true)
	})

	it('sees the inline styles that prove it', () => {
		expect(isHidden(element('<div style="display: none">x</div>'))).toBe(true)
		expect(isHidden(element('<div style="visibility: hidden">x</div>'))).toBe(true)
	})

	it('keeps an ordinary element', () => {
		expect(isHidden(element('<div>x</div>'))).toBe(false)
	})

	it('believes checkVisibility when the element really has no box', () => {
		stubCheckVisibility()
		expect(isHidden(element('<div style="display: none">x</div>'))).toBe(true)
	})

	/**
	 * The regression that emptied a whole capture: `checkVisibility()` answers false for an
	 * element that generates no box, and `display: contents` is exactly that.
	 */
	it('does not call a display: contents wrapper hidden', () => {
		stubCheckVisibility()
		const wrapper = element('<div style="display: contents"><p>kept</p></div>')
		expect(computedDisplay(wrapper)).toBe('contents')
		expect(isHidden(wrapper)).toBe(false)
	})

	it('treats an element the API refuses to judge as visible', () => {
		Reflect.set(Element.prototype, 'checkVisibility', () => {
			throw new Error('not supported here')
		})
		expect(isHidden(element('<div>x</div>'))).toBe(false)
	})
})

describe('computedDisplay', () => {
	it('reads the computed value rather than the inline one', () => {
		document.body.innerHTML = '<style>.stacked { display: grid }</style><div class="stacked">x</div>'
		const stacked = document.body.lastElementChild
		expect(computedDisplay(stacked!)).toBe('grid')
	})

	it('reports an empty string when the page cannot be asked', () => {
		// A detached node still has an owner document, so the honest "cannot be asked" case is
		// a node whose document has no view.
		const orphan = document.implementation.createHTMLDocument('x').createElement('div')
		expect(computedDisplay(orphan)).toBe('')
	})
})
