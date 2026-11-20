/**
 * What counts as content, and what is only the page around it.
 *
 * Two different questions live here, and keeping them in one file is deliberate — both
 * answer "does this belong in a capture?", one by tag and one by shape:
 *
 * - tags that never carry prose (`script`, `form`, `nav`, …), removed outright;
 * - a `<div>` that is navigation, a cookie banner or a sidebar by its role or its name,
 *   removed only while it looks like a banner rather than an article.
 */

/**
 * Removed before anything is read.
 *
 * `<header>` and `<footer>` are deliberately absent: inside an article they often carry the
 * title and byline, and dropping them would take that out of an article.
 */
export const NON_CONTENT_TAGS: ReadonlySet<string> = new Set([
	'script',
	'style',
	'noscript',
	'template',
	'svg',
	'canvas',
	'iframe',
	'object',
	'embed',
	'video',
	'audio',
	'source',
	'track',
	'form',
	'input',
	'button',
	'select',
	'textarea',
	'option',
	'progress',
	'meter',
	'dialog',
	'nav',
	'aside',
])

/** Attributes that survive the clone; anything else is markup noise in a text payload. */
export const KEPT_ATTRIBUTES: ReadonlySet<string> = new Set([
	'href',
	'src',
	'alt',
	'title',
	'colspan',
	'rowspan',
	'start',
	'datetime',
	'lang',
	'dir',
	'type',
	'role',
	'aria-label',
	'aria-hidden',
])

/** `class` survives only where it carries code language information. */
export const KEEPS_CLASS_TAGS: ReadonlySet<string> = new Set(['CODE', 'PRE'])

/**
 * Page chrome that survives the tag filter because it lives in a `<div>`, by the names
 * sites give it.
 *
 * `editsection` is the per-heading "edit" affordance of a wiki: a bracketed link that sits
 * inside the heading and reads as an action the model may think it is being asked to take.
 * The name is the shape of a small control next to content, which is what the other hints
 * are too — the content guard below is what keeps a page *about* editing.
 */
const CHROME_HINTS =
	/(cookie|consent|gdpr|newsletter|subscribe|signup|breadcrumb|pagination|pager|share|social|related|sponsor|advert|promo|sidebar|site-nav|skip-link|toolbar|masthead|editsection)/i

/** Roles that are the page's frame rather than its content. */
const CHROME_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search'])

/** A block large enough to be content whatever it is called. */
const CONTENT_CHARS = 600
/** Structure that says the same thing. */
const CONTENT_STRUCTURE_SELECTOR = 'p, pre, table, h1, h2, h3'
const CONTENT_STRUCTURE_COUNT = 3

/** Whether a tag never contributes to a capture. */
export function isRemovedTag(tag: string): boolean {
	return NON_CONTENT_TAGS.has(tag)
}

/**
 * Whether a `<div>`-shaped block is page chrome.
 *
 * Matched on the element's own hints and only removed when it looks like a banner rather
 * than real content, so an article about cookies or a pricing table inside a wrapper called
 * `sidebar-layout` stays.
 */
export function isBoilerplate(element: Element): boolean {
	const role = element.getAttribute('role')
	if (role && CHROME_ROLES.has(role)) return true

	const hints = `${element.id} ${element.getAttribute('class') ?? ''} ${element.getAttribute('aria-label') ?? ''}`
	if (!CHROME_HINTS.test(hints)) return false
	if ((element.textContent ?? '').trim().length > CONTENT_CHARS) return false
	if (element.querySelectorAll(CONTENT_STRUCTURE_SELECTOR).length > CONTENT_STRUCTURE_COUNT) return false
	return true
}
