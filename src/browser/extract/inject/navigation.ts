/**
 * The page's menus: the links a page offers to somewhere else.
 *
 * A capture is read by a model that has to answer "where do I find X", and the answer is
 * usually a page the site links from every page — a docs tree, a chapter list, a site menu.
 * That is not content: it must never enter the region the article is scored from, or a
 * sidebar of forty links wins the score and becomes the page. So it is collected here,
 * separately, and the pipeline gives it a section of its own at the end of the document.
 *
 * Two things make this different from every other selector in this folder:
 *
 * - **Hidden subtrees are wanted.** The links behind a dropdown are `display: none` until it
 *   opens, and `isHidden` would drop exactly the menu a reader has to click to see. The
 *   markup holds them anyway, so this reads the live DOM rather than the cleaned clone.
 * - **Links the page only names in a class are still menus.** Not every sidebar is a `<nav>`
 *   or carries a role: `isBoilerplate` drops a block called `sidebar` for its links, which is
 *   right for content and wrong for discovery, so a chrome-shaped block that is mostly links
 *   is read here too.
 */
import { absoluteUrl } from './metadata'
import type { NavLink } from './types'

/**
 * Elements that say for themselves that they are navigation.
 *
 * `details` is here because it is a disclosure widget: on a docs site the chapter list is
 * often folded into one, and the links are in the markup whether or not a reader opened it.
 */
const CONTAINER_SELECTOR = 'nav, aside, header, details, [role="navigation"], [role="complementary"]'
/** A chrome-shaped block needs this many links before it is a menu rather than a teaser. */
const MIN_MENU_LINKS = 3
/** …and this much of its text inside anchors, or it is prose that happens to hold a link. */
const MENU_DENSITY = 0.6
/** Blocks a site named after a menu, which the boilerplate rule drops for carrying links. */
const MENU_NAME = /(^|[\s_-])(nav|navbar|menu|sidebar|toc|contents|links|docs?)([\s_-]|$)/i
const MAX_TITLE_CHARS = 80
/** More than this is a directory rather than a way around the site. */
export const MAX_NAV_LINKS = 60
/**
 * How many links one menu may contribute.
 *
 * Without this a single list wins the whole budget: on a Wikipedia article the language
 * switcher holds the article in three hundred languages, and it would push the article's own
 * "See also" and its category links out of the capture entirely.
 */
const MAX_PER_MENU = 16
/**
 * Links that are about the site rather than about its content.
 *
 * A header carries these on nearly every page — a news site's own registration link is not a
 * place an answer lives, and six of them on every capture is six lines a model has to read
 * past. Deliberately a short list of *actions on an account*: "About" and "Contact" stay,
 * because a reader may genuinely be looking for them.
 */
const ACCOUNT_ACTION = /^(sign ?in|log ?in|sign ?up|register|create (an )?account|my account|donate|subscribe)$/i

function squash(text: string): string {
	return text.replace(/\s+/g, ' ').trim()
}

/**
 * The link's own words, or the name an icon-only link carries for a screen reader.
 *
 * A card link wraps its headline in a heading and surrounds it with a timestamp and a summary
 * — `12 hrs agoUkraine drones…The prime minister said` is three elements' text in a row — so a
 * heading inside the anchor wins over the anchor's whole text. Everything else falls back to
 * the text, then to what a screen reader would say.
 *
 * A title with no letters at all is an icon with no name — a lone `→` or a `+` — and putting
 * it in the list would give the model a bullet it cannot follow.
 */
function titleOf(anchor: Element): string {
	const candidates = [
		anchor.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]')?.textContent ?? '',
		anchor.textContent ?? '',
		anchor.getAttribute('aria-label') ?? '',
		anchor.getAttribute('title') ?? '',
		anchor.querySelector('img')?.getAttribute('alt') ?? '',
	]
	const title = candidates.map(squash).find(Boolean) ?? ''
	// A single character is an affordance, not a name: Wikipedia's navbox opens with `v t e`,
	// and a one-letter bullet tells the model nothing about where it goes.
	if (title.length < 2 || !/\p{L}/u.test(title)) return ''
	if (ACCOUNT_ACTION.test(title)) return ''
	return title.length > MAX_TITLE_CHARS ? `${title.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : title
}

/** Where the link goes, or `''` when it does not lead anywhere else. */
function urlOf(anchor: Element, baseUrl: string, selfUrl: string): string {
	const raw = (anchor.getAttribute('href') ?? '').trim()
	// A fragment is a place *in* this page, and the outline already names those.
	if (!raw || raw.startsWith('#')) return ''
	if (/^(javascript|mailto|tel|data):/i.test(raw)) return ''
	const url = absoluteUrl(raw, baseUrl)
	const bare = (value: string): string => value.replace(/#.*$/, '').replace(/\/+$/, '')
	return bare(url) === bare(selfUrl) ? '' : url
}

/** Blocks the boilerplate rule drops for their links: a sidebar with no semantic tag. */
function namedMenus(root: ParentNode): Element[] {
	let elements: Element[]
	try {
		elements = Array.from(root.querySelectorAll('div, section, ul, details'))
	} catch {
		return []
	}
	return elements.filter((element) => {
		if (!MENU_NAME.test(`${element.id} ${element.getAttribute('class') ?? ''}`)) return false
		const anchors = element.querySelectorAll('a[href]')
		if (anchors.length < MIN_MENU_LINKS) return false
		const own = squash(element.textContent ?? '').length
		if (own === 0) return true
		let linked = 0
		for (const anchor of Array.from(anchors)) linked += squash(anchor.textContent ?? '').length
		return linked / own >= MENU_DENSITY
	})
}

function depthOf(element: Element): number {
	let depth = 0
	let node = element.parentElement
	while (node) {
		depth += 1
		node = node.parentElement
	}
	return depth
}

/**
 * How much a menu is *about this page* rather than about the site.
 *
 * A site's own utilities — a language switcher, "recent changes", "upload file" — sit in the
 * page frame and hold far more links than the article's own menus, so DOM order alone would
 * let them win. A menu inside the content area names the pages this one is next to; a menu in
 * the frame names the site. Lower is better, and the content menus are read first.
 */
function proximityOf(element: Element): number {
	if (element.closest('main, article, [role="main"]')) return 0
	if (element.closest('aside, [role="complementary"]')) return 1
	return 2
}

/** A menu whose links mostly leave the site is an index of somewhere else, not a way around here. */
const OFFSITE_SHARE = 0.8

/**
 * How many links a menu adds that are worth having.
 *
 * Ranking menus is what makes this useful: a page carries a handful of two-link utility
 * menus — "Talk", "Edit", "View history" — beside the one menu that actually maps the site,
 * and reading them in DOM order lets the utility menus fill the budget before the map is
 * reached. So a menu is ranked by how many on-site links it holds: the richest menu first,
 * which on a docs page is its sidebar, on a news page the list of related stories, and on
 * Wikipedia the navbox of related subjects.
 */
function usefulLinks(element: Element, host: string): number {
	let useful = 0
	for (const anchor of Array.from(element.querySelectorAll('a[href]'))) {
		const url = absoluteUrl(anchor.getAttribute('href') ?? '', '')
		if (!url) continue
		try {
			const parsed = new URL(url)
			if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
			if (parsed.hostname === host) useful += 1
		} catch {
			continue
		}
	}
	return useful
}

/**
 * Whether a menu mostly points at other hostnames.
 *
 * This is what a language switcher is: three hundred links to the same article on `de.`, `ja.`
 * and `pt.` Wikipedia, every one of them off `en.wikipedia.org`. It sits inside the article's
 * own header on Vector, so content proximity alone lets it win; the links leaving the host is
 * the tell that says this menu is an index rather than a way around the page. Such a menu is
 * read last rather than dropped, because a docs site that links out from its sidebar is still
 * worth a few lines.
 */
function mostlyOffsite(element: Element, host: string): boolean {
	if (!host) return false
	const total = Array.from(element.querySelectorAll('a[href]')).length
	if (total === 0) return false
	return usefulLinks(element, host) / total < 1 - OFFSITE_SHARE
}

/**
 * Every link the page offers to somewhere else, in reading order.
 *
 * Menus that belong to the content come first, then the page's side panels, then its frame —
 * see `proximityOf` — and a menu that mostly leaves the site goes after all of those. A
 * container inside one already read is skipped: a menu inside a menu is the same menu, and
 * every `<header>` would otherwise be read twice because it holds the `<nav>` it is there for.
 */
export function collectNavigation(
	root: ParentNode,
	options: { baseUrl?: string; selfUrl?: string; maxLinks?: number } = {},
): NavLink[] {
	const baseUrl = options.baseUrl ?? ''
	const selfUrl = options.selfUrl ?? ''
	const max = options.maxLinks ?? MAX_NAV_LINKS

	let host = ''
	try {
		host = new URL(selfUrl || baseUrl).hostname
	} catch {
		host = ''
	}

	let semantic: Element[] = []
	try {
		semantic = Array.from(root.querySelectorAll(CONTAINER_SELECTOR))
	} catch {
		// A selector that the page's own document rejects leaves the named menus to answer.
	}
	const containers = [...semantic, ...namedMenus(root)].sort((left, right) => {
		const offsite = Number(mostlyOffsite(left, host)) - Number(mostlyOffsite(right, host))
		if (offsite !== 0) return offsite
		const richness = usefulLinks(right, host) - usefulLinks(left, host)
		return richness || proximityOf(left) - proximityOf(right) || depthOf(left) - depthOf(right)
	})

	const links: NavLink[] = []
	const taken: Element[] = []
	const seen = new Set<string>()
	for (const container of containers) {
		if (taken.some((outer) => outer !== container && outer.contains(container))) continue
		taken.push(container)
		let fromMenu = 0
		for (const anchor of Array.from(container.querySelectorAll('a[href]'))) {
			if (fromMenu >= MAX_PER_MENU) break
			const title = titleOf(anchor)
			if (!title) continue
			const url = urlOf(anchor, baseUrl, selfUrl)
			if (!url || seen.has(url)) continue
			seen.add(url)
			links.push({ title, url })
			fromMenu += 1
			if (links.length >= max) return links
		}
	}
	return links
}
