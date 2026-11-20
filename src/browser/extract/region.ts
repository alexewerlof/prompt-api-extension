/**
 * Which part of the page the capture keeps.
 *
 * Readability-style readers answer "what is the article here?" and the answer is a subtree —
 * good prose pages, a fragment on everything else, and never an explanation. This answers the
 * narrower question the harness actually needs: *which element holds the page's content*,
 * scored from facts that survive cleaning (tags, text, links, headings), returning the element
 * so the caller can decide whether to trust it.
 *
 * It runs over the **cleaned** markup rather than the live document, which is why it is pure
 * and needs no browser: `cleanMarkup` has already removed `nav`, `aside`, forms, buttons and
 * everything the page reported invisible, and `isBoilerplate` now runs on the live element
 * before the clone exists. So what is left is content-shaped by construction, and a link-heavy
 * block that survived cleaning is an index or a list of related posts rather than site chrome.
 *
 * The score is deliberately crude. A page that scores wrong becomes a fixture with a `why`,
 * which is a better teacher than a tunable weight nobody remembers the reason for.
 */
import { htmlToMarkdown } from './markdown'

/** Below this a "region" is a fragment of the page, not the page. */
export const MIN_REGION_WORDS = 120
/** A region has to hold this share of the page's words to be believed. */
const MIN_BODY_SHARE = 0.5
/** A block that is mostly links is an index, not prose — however much text it holds. */
const MAX_LINK_DENSITY = 0.6
/** Elements that say for themselves what they are. */
const SEMANTIC_ROOTS = 'main, [role="main"], article, [itemprop="articleBody"]'
/** Blocks that carry a sentence rather than a label. */
const PROSE_BLOCKS = 'p, pre, blockquote, td, dd, li > p'
/** Headings do not score, but their presence is structure worth keeping. */
const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6'

export interface RegionStats {
	/** Words in the region's own text. */
	words: number
	/** Characters inside links, as a share of all characters: an index scores near 1. */
	linkDensity: number
	headings: number
	paragraphs: number
}

export interface RegionChoice {
	/** The region as markdown, so the caller never re-renders it. */
	markdown: string
	/** Where the region was, for the report: `div > article:nth-of-type(2)`. */
	selector: string
	stats: RegionStats
}

function collapse(text: string): string {
	return text.replace(/\s+/g, ' ').trim()
}

function wordCount(text: string): number {
	return (text.match(/\S+/g) ?? []).length
}

/** Characters inside links, as a share of the element's own text. */
export function linkDensity(element: Element): number {
	const total = collapse(element.textContent ?? '').length
	if (total === 0) return 1
	let linked = 0
	for (const anchor of Array.from(element.querySelectorAll('a'))) {
		linked += collapse(anchor.textContent ?? '').length
	}
	return Math.min(1, linked / total)
}

/**
 * How much prose a block looks like it holds.
 *
 * Length and punctuation, nothing cleverer: a sentence has commas and full stops, a menu item
 * or a button label does not. `cleanMarkup` has already removed the buttons.
 */
function blockScore(text: string): number {
	const commas = (text.match(/[,،]/g) ?? []).length
	return 1 + Math.min(text.length, 1200) / 100 + commas
}

/** A short, human-readable path to the element, for the report and the debug line. */
function selectorOf(element: Element, depth = 3): string {
	const parts: string[] = []
	let node: Element | null = element
	while (node && parts.length < depth && node.tagName.toLowerCase() !== 'body') {
		const siblings = node.parentElement
			? Array.from(node.parentElement.children).filter((child) => child.tagName === node?.tagName)
			: [node]
		const index = siblings.indexOf(node) + 1
		parts.unshift(`${node.tagName.toLowerCase()}${siblings.length > 1 ? `:nth-of-type(${index})` : ''}`)
		node = node.parentElement
	}
	return parts.join(' > ')
}

function statsOf(element: Element): RegionStats {
	const text = collapse(element.textContent ?? '')
	return {
		words: wordCount(text),
		linkDensity: linkDensity(element),
		headings: element.querySelectorAll(HEADING_SELECTOR).length,
		paragraphs: element.querySelectorAll(PROSE_BLOCKS).length,
	}
}

/** Semantic roots the site declared, best first. */ function semanticRoots(doc: Document): Element[] {
	return Array.from(doc.querySelectorAll(SEMANTIC_ROOTS)).sort((left, right) => {
		const score = (element: Element): number => {
			const stats = statsOf(element)
			return stats.words * (1 - stats.linkDensity)
		}
		return score(right) - score(left)
	})
}

/**
 * Whether a block is a region at all: enough words to be content, and not so many links that
 * it is an index. A small page's whole content passes on its share of the page even though it
 * never reaches the absolute floor.
 */
function worthKeeping(stats: RegionStats, bodyWords: number): boolean {
	if (stats.linkDensity > MAX_LINK_DENSITY) return false
	return stats.words >= MIN_REGION_WORDS || stats.words / bodyWords >= MIN_BODY_SHARE
}

/**
 * The element that holds the page's content, or `null` when nothing earned it.
 *
 * A page's own declaration wins when it is credible — `<main>`, `role="main"`, `<article>` —
 * because a framework that marks its content region has answered the question already. When
 * there is no such element, or it is a shell, the scored blocks decide.
 */
export function chooseRegion(html: string): RegionChoice | null {
	if (!html.trim()) return null
	let doc: Document
	try {
		doc = new DOMParser().parseFromString(html, 'text/html')
	} catch {
		return null
	}
	const body = doc.body
	if (!body) return null

	const bodyWords = wordCount(collapse(body.textContent ?? ''))
	if (bodyWords === 0) return null

	// A scored-element pass: every prose block votes for its parent, and half a vote for its
	// grandparent, so a wrapper that holds several paragraphs outranks the paragraphs
	// themselves.
	const votes = new Map<Element, number>()
	const vote = (element: Element | null, amount: number): void => {
		if (!element) return
		votes.set(element, (votes.get(element) ?? 0) + amount)
	}
	for (const block of Array.from(doc.querySelectorAll(PROSE_BLOCKS))) {
		const text = collapse(block.textContent ?? '')
		if (text.length < 20) continue
		const score = blockScore(text)
		vote(block.parentElement, score)
		vote(block.parentElement?.parentElement ?? null, score / 2)
	}

	let best: Element | null = null
	let bestScore = 0
	for (const [element, score] of votes) {
		const stats = statsOf(element)
		if (!worthKeeping(stats, bodyWords)) continue
		const weighted = score * (1 - stats.linkDensity)
		if (weighted > bestScore) {
			best = element
			bestScore = weighted
		}
	}

	for (const root of semanticRoots(doc)) {
		const stats = statsOf(root)
		if (!worthKeeping(stats, bodyWords)) continue
		// A declared root that holds a real share of the page beats a block that merely scored
		// well inside it; one that holds a sliver is a widget, not the page.
		if (!best || stats.words / bodyWords >= MIN_BODY_SHARE) {
			best = root
		}
		break
	}

	if (!best) return null
	// `body` and `html` are the whole page: keeping them says nothing, and the page candidate
	// already holds that text.
	if (best === body || best.tagName.toLowerCase() === 'html') return null

	const stats = statsOf(best)
	if (stats.words / bodyWords < MIN_BODY_SHARE) return null

	return {
		markdown: htmlToMarkdown(best.outerHTML),
		selector: selectorOf(best),
		stats,
	}
}
