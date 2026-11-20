/**
 * The accessibility skeleton: the page described by what it is and what can be done in it.
 *
 * This is the representation that makes a dashboard or a settings page readable at all —
 * cleaned markup drops forms and buttons, so a control-heavy shell loses everything that
 * matters. It is built from the **live** DOM rather than the cleaned clone, because role,
 * name and state live in attributes the clone throws away.
 *
 * The output is markup-shaped so the section splitter still finds headings: a heading
 * becomes a markdown heading, everything else becomes a list line, and depth becomes
 * indentation.
 */
import type { DropReason } from './types'
import { isHidden } from './visibility'

const MAX_ARIA_LINES = 600
const MAX_ARIA_CHARS = 60_000
const MAX_NAME_CHARS = 90
const MAX_TEXT_CHARS = 240
const MAX_DEPTH = 6
/** A path longer than this is a session token, not a page the reader can retype. */
const MAX_SHORT_HREF = 60

const CONTROL_SELECTOR =
	'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"]'

/** Tags that never describe anything a reader can see. */
const SKIPPED_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg'])

/** Roles whose whole subtree is not content, whatever it holds. */
const SKIPPED_ROLES = new Set(['banner', 'contentinfo'])

const INPUT_ROLES: Record<string, string> = {
	checkbox: 'checkbox',
	radio: 'radio',
	range: 'slider',
	submit: 'button',
	button: 'button',
	reset: 'button',
	file: 'button',
	color: 'button',
	image: 'button',
	search: 'searchbox',
	number: 'spinbutton',
}

/**
 * How many interactive elements the page has.
 *
 * What it is for: a page with many controls and little prose is an app surface, and the
 * pipeline prefers this skeleton there. Counted on the whole document, because a toolbar
 * that lives outside `main` is still a toolbar.
 */
export function countControls(root: ParentNode): number {
	try {
		return root.querySelectorAll(CONTROL_SELECTOR).length
	} catch {
		return 0
	}
}

function flatten(value: string, limit = MAX_NAME_CHARS): string {
	return value.replace(/\s+/g, ' ').trim().slice(0, limit)
}

/** The role an element has by virtue of being what it is. */
function impliedRole(element: Element): string {
	const tag = element.tagName.toLowerCase()
	if (/^h[1-6]$/.test(tag)) return 'heading'
	switch (tag) {
		case 'a':
			return element.hasAttribute('href') ? 'link' : ''
		case 'button':
		case 'summary':
			return 'button'
		case 'img':
			return (element.getAttribute('alt') ?? '').trim() ? 'image' : ''
		case 'ul':
		case 'ol':
		case 'menu':
			return 'list'
		case 'li':
			return 'listitem'
		case 'table':
			return 'table'
		case 'tr':
			return 'row'
		case 'th':
		case 'td':
			return 'cell'
		case 'caption':
			return 'caption'
		case 'select':
			return 'combobox'
		case 'textarea':
			return 'textbox'
		case 'dialog':
			return 'dialog'
		case 'details':
		case 'fieldset':
			return 'group'
		case 'form':
			return 'form'
		case 'main':
			return 'main'
		case 'article':
			return 'article'
		case 'p':
			return 'paragraph'
		case 'pre':
			return 'code'
		case 'blockquote':
			return 'quote'
		case 'input': {
			const type = (element.getAttribute('type') ?? 'text').toLowerCase()
			return INPUT_ROLES[type] ?? 'textbox'
		}
		default:
			return ''
	}
}

function headingLevel(element: Element): number {
	const tag = element.tagName.toLowerCase()
	if (/^h[1-6]$/.test(tag)) return Number(tag.slice(1))
	const level = Number(element.getAttribute('aria-level') ?? '')
	return level >= 1 && level <= 6 ? level : 2
}

/**
 * The control's name, from the places a browser looks before it reads the element's own text.
 *
 * A wrapping `<label>` is the common shape for a checkbox and the only thing naming it — an
 * `<input>` has no text of its own, so without this every checkbox in a settings page reads
 * as `- checkbox` and the skeleton says nothing about what it toggles.
 */
function labelOf(element: Element): string {
	const labelledBy = element.getAttribute('aria-labelledby')
	if (labelledBy) {
		const doc = element.ownerDocument
		const parts = labelledBy
			.split(/\s+/)
			.map((id) => doc.getElementById(id))
			.filter((node): node is HTMLElement => Boolean(node))
			.map((node) => node.innerText ?? node.textContent ?? '')
			.join(' ')
		const name = flatten(parts)
		if (name) return name
	}
	const ariaLabel = flatten(element.getAttribute('aria-label') ?? '')
	if (ariaLabel) return ariaLabel
	const wrapper = element.closest('label')
	if (wrapper) {
		const name = flatten(wrapper.textContent ?? '')
		if (name) return name
	}
	return flatten(element.getAttribute('title') ?? element.getAttribute('placeholder') ?? '')
}

function textOf(element: Element): string {
	return flatten((element as HTMLElement).innerText ?? element.textContent ?? '', MAX_TEXT_CHARS)
}

/** A control is named by its visible text when nothing else is available. */
function controlName(element: Element): string {
	return labelOf(element) || textOf(element)
}

function stateOf(element: Element): string {
	const states: string[] = []
	if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') {
		states.push('disabled')
	}
	const type = (element.getAttribute('type') ?? '').toLowerCase()
	const checked = (element as HTMLInputElement).checked
	if (typeof checked === 'boolean' && (type === 'checkbox' || type === 'radio')) {
		if (checked) states.push('checked')
	} else if (element.getAttribute('aria-checked') === 'true') {
		states.push('checked')
	}
	if (element.getAttribute('aria-expanded') === 'true') states.push('expanded')
	if (element.getAttribute('aria-selected') === 'true') states.push('selected')
	if (element.getAttribute('aria-pressed') === 'true') states.push('pressed')
	return states.length ? ` [${states.join(', ')}]` : ''
}

/** Same-origin link target, kept only when it is short enough to be worth the tokens. */
function shortHref(element: Element, baseUrl: string): string {
	const raw = element.getAttribute('href') ?? ''
	if (!raw || raw.startsWith('#') || raw.startsWith('javascript:')) return ''
	try {
		const url = new URL(raw, baseUrl)
		const origin = element.ownerDocument.location?.origin ?? ''
		if (url.origin !== origin) return ''
		const path = `${url.pathname}${url.search}`
		return path.length <= MAX_SHORT_HREF ? path : ''
	} catch {
		return ''
	}
}

export interface SkeletonOptions {
	/** Resolves a link target against the page it came from. */
	baseUrl: string
	maxLines?: number
	maxChars?: number
	/** Reported for every hidden subtree, so a `debug` report can name it. */
	record?: (element: Element, reason: DropReason) => void
}

/**
 * Describe the page as a tree of roles, names, states and headings.
 *
 * `root` is normally `document.body`. The walk stops at the line and character caps rather
 * than at a depth, because a skeleton is useful while it is smaller than the text it stands
 * for, and a machine-generated page can nest without limit.
 */
export function buildAccessibilitySkeleton(root: ParentNode, options: SkeletonOptions): string {
	const maxLines = options.maxLines ?? MAX_ARIA_LINES
	const maxChars = options.maxChars ?? MAX_ARIA_CHARS
	const record = options.record ?? (() => {})
	const lines: string[] = []
	let chars = 0
	let exhausted = false

	const emit = (line: string, depth: number): void => {
		if (exhausted) return
		if (lines.length >= maxLines || chars >= maxChars) {
			exhausted = true
			return
		}
		const rendered = `${'  '.repeat(Math.min(depth, MAX_DEPTH))}- ${line}`
		lines.push(rendered)
		chars += rendered.length + 1
	}

	const walkChildren = (element: Element, depth: number): void => {
		for (const child of Array.from(element.children)) walk(child, depth)
	}

	const walk = (element: Element, depth: number): void => {
		if (exhausted) return
		if (isHidden(element)) {
			record(element, 'hidden')
			return
		}
		if (SKIPPED_TAGS.has(element.tagName.toLowerCase())) return

		const explicitRole = (element.getAttribute('role') ?? '').trim().toLowerCase()
		if (explicitRole === 'presentation' || explicitRole === 'none') {
			walkChildren(element, depth)
			return
		}
		// Page chrome rather than content: the skeleton is for app surfaces, where a nav *is*
		// content, but the site banner and footer never are.
		if (SKIPPED_ROLES.has(explicitRole)) return

		const role = explicitRole || impliedRole(element)
		switch (role) {
			case 'heading': {
				const name = textOf(element)
				if (name) emit(`${'#'.repeat(headingLevel(element))} ${name}`, depth)
				return
			}
			case 'link': {
				const name = controlName(element)
				if (!name) {
					walkChildren(element, depth)
					return
				}
				const href = shortHref(element, options.baseUrl)
				emit(`link "${name}"${href ? ` → ${href}` : ''}`, depth)
				return
			}
			case 'image': {
				const alt = flatten(element.getAttribute('alt') ?? '')
				if (alt) emit(`image "${alt}"`, depth)
				return
			}
			case 'button':
			case 'tab':
			case 'menuitem':
			case 'option': {
				const name = controlName(element)
				if (name) emit(`${role} "${name}"${stateOf(element)}`, depth)
				return
			}
			case 'textbox':
			case 'searchbox':
			case 'combobox':
			case 'spinbutton':
			case 'checkbox':
			case 'radio':
			case 'slider':
			case 'switch': {
				const name = controlName(element)
				emit(`${role}${name ? ` "${name}"` : ''}${stateOf(element)}`, depth)
				return
			}
			case 'list': {
				const name = labelOf(element)
				emit(name ? `list "${name}"` : 'list', depth)
				walkChildren(element, depth + 1)
				return
			}
			case 'listitem': {
				if (element.children.length === 0) {
					const text = textOf(element)
					if (text) emit(text, depth + 1)
					return
				}
				walkChildren(element, depth + 1)
				return
			}
			case 'table':
			case 'row': {
				const name = role === 'table' ? labelOf(element) : ''
				emit(name ? `${role} "${name}"` : role, depth)
				walkChildren(element, depth + 1)
				return
			}
			case 'paragraph':
			case 'quote':
			case 'code':
			case 'cell':
			case 'caption': {
				const text = textOf(element)
				if (text) emit(text, depth)
				return
			}
			case 'main':
			case 'article': {
				// These say nothing by themselves and would only add a line.
				walkChildren(element, depth)
				return
			}
			case 'dialog':
			case 'group':
			case 'form':
			case 'region':
			case 'navigation': {
				const name = labelOf(element)
				if (name) emit(`${role} "${name}"`, depth)
				walkChildren(element, depth + 1)
				return
			}
			default: {
				if (element.children.length === 0) {
					const text = textOf(element)
					if (text) emit(text, depth)
					return
				}
				// Unnamed wrappers are transparent: their children stay at this depth.
				walkChildren(element, depth)
			}
		}
	}

	try {
		for (const child of Array.from(root.children)) walk(child, 0)
	} catch {
		// A page that fights the walk still gets whatever was emitted before it failed.
	}
	return lines.join('\n')
}
