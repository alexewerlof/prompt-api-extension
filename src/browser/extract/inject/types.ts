/**
 * The contract of the in-page extraction.
 *
 * The extraction is one function that `chrome.scripting.executeScript({ func })` serializes
 * and runs inside the tab, so nothing in this folder may rely on module scope: see
 * `inject/AGENTS.md`. Types are the exception — they vanish at build time.
 */

export type InjectMode = 'page' | 'selection'

/** One menu entry: the words a reader follows, and where they go. */
export interface NavLink {
	title: string
	url: string
}

export interface InjectRequest {
	mode: InjectMode
	/** Hard cap on the serialized HTML, to protect the message channel. */
	maxHtmlChars?: number
	/**
	 * Record why each removed subtree went. Development only: the panel never asks, and
	 * `dev/pages/report.mjs` is the one caller. It costs nothing when off.
	 */
	debug?: boolean
}

/** Why a subtree was thrown away. */
export type DropReason = 'hidden' | 'tag' | 'chrome'

/** One subtree the extraction threw away, for `debug`. */
export interface DroppedSubtree {
	tag: string
	id: string
	className: string
	role: string
	/** Characters of text that went with it. */
	chars: number
	reason: DropReason
}

export interface InjectResult {
	url: string
	baseUrl: string
	canonicalUrl: string
	title: string
	description: string
	lang: string
	faviconUrl: string
	byline: string
	publishedTime: string
	html: string
	text: string
	/** Accessibility skeleton of the live page: roles, names, states, headings. */
	aria: string
	/**
	 * The page's menus: the links it offers to other pages. Collected separately from content
	 * because a sidebar of links must never score as the page, and read from the **live** DOM
	 * because a dropdown's links are hidden until it opens.
	 */
	navigation: NavLink[]
	/** Visible interactive elements, used to recognise app-shaped pages. */
	controls: number
	selection: string
	/** True when a size cap cut the payload. */
	truncated: boolean
	/** Only when the request asked for `debug`: what was dropped, and why. */
	debug?: DroppedSubtree[]
	/** Error message when extraction itself failed inside the page. */
	error?: string
}
