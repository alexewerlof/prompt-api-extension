/**
 * The in-page half of a capture.
 *
 * Serialized into the page by `page.evaluate`, exactly like `extractPageInPageContext` is
 * serialized by `chrome.scripting.executeScript`, so it must stay self-contained: no
 * imports, no helpers from this module.
 *
 * The hard part is the visibility record. `checkVisibility()` can only be asked of a *live*
 * node, but the capture is the *cloned* tree with `script`/`noscript` removed — so the two
 * trees are walked side by side and each invisible element is named by its path in the
 * clone (`0.12.3`, child indices from `<html>`). A document-order index would silently
 * drift the moment a removed `<script>` shifts it, which is exactly the bug that made one
 * capture claim the whole page body was invisible.
 *
 * Shadow content is not captured: `outerHTML` serializes the light tree only, so a page
 * built entirely from web components captures empty. The extractor does follow open shadow
 * roots, so that difference is a limit of the fixture, not of the extraction.
 *
 * @param {{ maxHtmlChars?: number }} [options]
 */
export function describePageForCapture(options) {
	const maxHtmlChars = options?.maxHtmlChars ?? 8_000_000

	const visibleText = (() => {
		try {
			return document.body.innerText ?? ''
		} catch {
			return ''
		}
	})()

	const invisibleTags = new Set(['SCRIPT', 'NOSCRIPT'])

	const clone = document.documentElement.cloneNode(true)
	for (const element of Array.from(clone.querySelectorAll('script, noscript'))) element.remove()

	/**
	 * Walk the live tree and the captured tree together and record every element the
	 * browser calls invisible, with the computed values that explain the verdict.
	 */
	const hidden = []
	const compare = (live, copy, path) => {
		const liveChildren = Array.from(live.children).filter((element) => !invisibleTags.has(element.tagName))
		const copyChildren = Array.from(copy.children)
		for (let index = 0; index < liveChildren.length; index += 1) {
			const liveElement = liveChildren[index]
			const copyElement = copyChildren[index]
			if (!copyElement) break
			const childPath = path === '' ? String(index) : `${path}.${index}`
			let visible = true
			const check = liveElement.checkVisibility
			if (typeof check === 'function') {
				try {
					visible = check.call(liveElement, { checkVisibilityCSS: true })
				} catch {
					visible = true
				}
			}
			if (!visible) {
				const style = getComputedStyle(liveElement)
				hidden.push({ path: childPath, display: style.display, visibility: style.visibility })
			}
			compare(liveElement, copyElement, childPath)
		}
	}
	compare(document.documentElement, clone, '')

	let html = clone.outerHTML
	let truncated = false
	if (html.length > maxHtmlChars) {
		html = html.slice(0, maxHtmlChars)
		truncated = true
	}

	const description = document.querySelector('meta[name="description"]')
	return {
		url: location.href,
		title: document.title,
		lang: document.documentElement.lang || '',
		description: description?.getAttribute('content')?.trim() ?? '',
		capturedAt: new Date().toISOString(),
		viewport: { width: innerWidth, height: innerHeight },
		userAgent: navigator.userAgent,
		visibleText,
		html,
		truncated,
		hidden,
		counts: { elements: document.querySelectorAll('*').length, hidden: hidden.length },
	}
}
