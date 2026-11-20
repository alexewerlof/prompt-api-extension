/**
 * The page as cleaned markup: the DOM a capture sends once the parts that are not content
 * are gone.
 *
 * It works on a **clone**, walking the live tree and the copy together, because two
 * questions can only be answered on the live node — whether it is visible, and whether its
 * open shadow root holds the text instead of its light children. The copy is what all the
 * other rules then run over: tag removal, page chrome, attribute stripping and the empty
 * containers left behind.
 */
import { KEEPS_CLASS_TAGS, KEPT_ATTRIBUTES, isBoilerplate, isRemovedTag } from './boilerplate'
import { absoluteUrl } from './metadata'
import type { DropReason } from './types'
import { isHidden } from './visibility'

/** Beyond this many images the payload is mostly URLs nobody will read. */
export const MAX_IMAGES = 20

/** Tags that carry their own meaning even with no text: removing them loses structure. */
const KEEPS_EMPTY_TAGS = new Set(['img', 'br', 'hr', 'td', 'th', 'li'])

export interface CleanMarkupOptions {
	/** Resolves a relative `href`/`src` against the page it came from. */
	baseUrl: string
	/** Hard cap on the serialized HTML, to protect the message channel. */
	maxHtmlChars: number
	/**
	 * Called for every subtree thrown away. Optional so that a `debug` report costs nothing
	 * when nobody is listening: the work is the call, not the array.
	 */
	record?: (element: Element, reason: DropReason) => void
}

export interface CleanMarkup {
	html: string
	truncated: boolean
}

/**
 * Deep-clone a node, following open shadow roots.
 *
 * A web component keeps its text in a shadow root, which `outerHTML` and a plain clone never
 * see, so the walk follows it. Two questions can only be answered on the **live** node and are
 * decided here: whether it is hidden, and whether it is page chrome — the copy only carries
 * whitelisted attributes, so `hidden`/`aria-hidden`/`class`/`id` would all be gone by the time
 * a rule over the clone could look at them.
 */
function createCloner(doc: Document, baseUrl: string, onDrop: (element: Element, reason: DropReason) => void) {
	let imagesCopied = 0

	const cloneNode = (node: Node, into: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			into.appendChild(doc.createTextNode(node.nodeValue ?? ''))
			return
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return

		const element = node as Element
		if (isHidden(element)) {
			onDrop(element, 'hidden')
			return
		}
		// Chrome is judged on the live element: the hints that name a banner, a sidebar or a
		// cookie bar live in `class`/`id`, and the clone has neither.
		if (isBoilerplate(element)) {
			onDrop(element, 'chrome')
			return
		}

		// An image without alt text contributes nothing to a text summary: its URL is a token
		// cost with no answer behind it.
		if (element.tagName === 'IMG') {
			const alt = (element.getAttribute('alt') ?? '').trim()
			if (!alt || imagesCopied >= MAX_IMAGES) return
			imagesCopied += 1
		}

		const copy = doc.createElement(element.tagName)
		const keepsClass = KEEPS_CLASS_TAGS.has(element.tagName)
		for (const attribute of Array.from(element.attributes)) {
			const name = attribute.name.toLowerCase()
			if (!KEPT_ATTRIBUTES.has(name) && !keepsClass) continue
			if (name === 'style' || name.startsWith('on')) continue
			if (name === 'srcset') continue
			if (element.tagName === 'IMG' && name === 'src') {
				copy.setAttribute('src', absoluteUrl(attribute.value, baseUrl))
				continue
			}
			if (element.tagName === 'A' && name === 'href') {
				copy.setAttribute('href', absoluteUrl(attribute.value, baseUrl))
				continue
			}
			copy.setAttribute(name, attribute.value)
		}

		const shadow = (element as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot
		const source = shadow ?? element
		for (const child of Array.from(source.childNodes)) cloneNode(child, copy)
		into.appendChild(copy)
	}

	return {
		/** Clone every child of `root` into a fresh container and hand the container back. */
		tree(root: ParentNode): Element {
			const container = doc.createElement('div')
			for (const child of Array.from(root.childNodes)) cloneNode(child, container)
			return container
		},
		/** Clone the children of `source` into an element that already exists. */
		into(source: ParentNode, target: Element): void {
			for (const child of Array.from(source.childNodes)) cloneNode(child, target)
		},
	}
}

/** Remove the non-content elements, and everything but the few attributes worth keeping. */
function stripNonContent(doc: Document, clone: Element, record: (element: Element, reason: DropReason) => void): void {
	const walker = doc.createTreeWalker(clone, NodeFilter.SHOW_ELEMENT)
	const doomed: Element[] = []
	let current = walker.nextNode()
	while (current) {
		const element = current as Element
		const tag = element.tagName.toLowerCase()
		if (isRemovedTag(tag)) {
			record(element, 'tag')
			doomed.push(element)
		} else {
			for (const attribute of Array.from(element.attributes)) {
				const name = attribute.name.toLowerCase()
				if (KEPT_ATTRIBUTES.has(name)) continue
				if (name === 'class' && KEEPS_CLASS_TAGS.has(element.tagName)) continue
				element.removeAttribute(attribute.name)
			}
		}
		current = walker.nextNode()
	}
	for (const element of doomed) element.remove()
}

/**
 * Drop containers that removal has emptied, repeatedly: emptying a child can empty its
 * parent, so one pass is not enough.
 */
function pruneEmpty(clone: Element): void {
	let changed = true
	while (changed) {
		changed = false
		for (const element of Array.from(clone.querySelectorAll('*'))) {
			if (element.children.length > 0) continue
			if ((element.textContent ?? '').trim() !== '') continue
			if (KEEPS_EMPTY_TAGS.has(element.tagName.toLowerCase())) continue
			element.remove()
			changed = true
		}
	}
}

/**
 * Clean one container into markup a chat can use.
 *
 * `root` is normally `document.body`. Same-origin frames are spliced in because the outer
 * DOM cannot see them at all: an embedded document is part of the page to a reader.
 */
export function cleanMarkup(root: ParentNode, options: CleanMarkupOptions): CleanMarkup {
	const doc = root.ownerDocument ?? document
	const record = options.record ?? (() => {})
	const cloner = createCloner(doc, options.baseUrl, record)
	const clone = cloner.tree(root)

	const iframes = root.querySelectorAll('iframe')
	if (iframes.length > 0) {
		for (const iframe of Array.from(iframes)) {
			try {
				const innerBody = iframe.contentDocument?.body
				if (!innerBody) continue
				const section = doc.createElement('section')
				cloner.into(innerBody, section)
				clone.appendChild(section)
			} catch {
				// Cross-origin frame; nothing can be done without host permission.
			}
		}
	}

	stripNonContent(doc, clone, options.record ?? (() => {}))
	pruneEmpty(clone)

	const html = clone.innerHTML
	if (html.length <= options.maxHtmlChars) return { html, truncated: false }
	return { html: html.slice(0, options.maxHtmlChars), truncated: true }
}
