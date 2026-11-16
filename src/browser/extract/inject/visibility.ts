/**
 * Whether the page is actually showing a node.
 *
 * This is the one judgement that cannot be made from markup alone, and getting it wrong is
 * costly in both directions: a visible subtree dropped loses the page (a `display: contents`
 * wrapper once emptied a whole capture), and an invisible one kept fills the prompt with
 * menus and modal templates.
 */

/** The element's computed `display`, or `''` when the page cannot be asked. */
export function computedDisplay(element: Element): string {
	try {
		const view = element.ownerDocument?.defaultView ?? window
		return view.getComputedStyle(element).display
	} catch {
		return ''
	}
}

/**
 * Whether a live element contributes nothing visible.
 *
 * Must be evaluated on the original node: the cleaned clone drops the attributes (`hidden`)
 * that prove it. `display: none` and `visibility: hidden` are checked on the element's own
 * style because that is cheap and catches the common inline case before any layout work.
 */
export function isHidden(element: Element): boolean {
	if (element.hasAttribute('hidden')) return true
	if (element.getAttribute('aria-hidden') === 'true') return true
	const style = (element as HTMLElement).style
	if (style?.display === 'none' || style?.visibility === 'hidden') return true

	const check = (element as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility
	if (typeof check !== 'function') return false
	try {
		if (check.call(element, { checkVisibilityCSS: true })) return false
	} catch {
		// An element the API refuses to judge is treated as visible: keeping text is the
		// recoverable mistake.
		return false
	}
	// `checkVisibility()` is false for an element that generates no box at all, and
	// `display: contents` is exactly that. Sites wrap the whole of a page's main column in
	// `<div role="main" style="display: contents">`, so trusting the verdict there threw away
	// the content and left only the site chrome. The children are still laid out and are
	// asked one at a time instead; a wrapper inside a `display: none` ancestor has no
	// laid-out children either, so nothing hidden comes back this way.
	return computedDisplay(element) !== 'contents'
}
