/**
 * The toolbar badge: the one place that says what the icon is reporting.
 *
 * A side panel lives beside the page it is about, so the two questions a reader has about the
 * icon have no room in the panel itself: **is this page connected** (so a read costs no
 * permission), and **is it in the chat I am looking at** (so a click adds or asks). One glyph
 * cannot answer both, and a single green tick answered the first while reading as the second —
 * a reader on a site they had allowed saw a tick, followed a link, and took it for "this page
 * is in the chat".
 *
 * So the two facts get a channel each:
 *
 * - **colour** is the script — green when the document answers, orange when it does not;
 * - **symbol** is the chat — `✓` when the page is in the open chat, `+` when a click would add it.
 *
 * That also makes the badge a promise about the click, which is what it is for: `+` means the
 * button adds, `✓` means it asks whether to replace this chat's copy or add another. The two
 * must agree, which is why the symbol comes from the same fact the click handler uses.
 *
 * A fifth state is neither: a page nothing may read at all — a browser page, an extension page,
 * a PDF — has no script to be green-or-orange about and no page that could be in a chat. It
 * shows no badge at all and **disables the button** (`chrome.action.disable`), which is the one
 * affordance a reader already knows: a dimmed action means there is nothing to do here. It is
 * deliberately not a glyph, because every glyph on this button is about a page the extension
 * can act on.
 *
 * Presence is *derived*, never stored: `chrome.action` keeps a badge per tab and Chrome clears
 * it when the tab closes, so the worker asks the page whether it answers and paints the answer.
 * Membership is pushed by the panel, because the open chat is the panel's fact.
 */

export type BridgeBadge = 'live' | 'elsewhere' | 'capture' | 'missing' | 'unreadable'

/** The facts a badge states, in one object so no call site can forget one. */
export interface BadgeFacts {
	/** The tab holds a document the extension may read at all. */
	readable: boolean
	/** That document answers the bridge, so a read of it costs no permission. */
	live: boolean
	/** The page is in the chat the panel is showing. */
	member: boolean
}

export interface BadgeSpec {
	/** Never more than two characters: Chrome fits about four. */
	text: string
	color: string
	/** The tooltip, which is also what a screen reader announces for the button. */
	title: string
	/**
	 * Whether the action itself is disabled for this tab.
	 *
	 * `chrome.action.disable` greys the icon and stops `action.onClicked` from firing, which is
	 * exactly what "nothing here can be added" means. A glyph could say it too, but the button
	 * would still look pressable — and a control that invites a click it will not receive is
	 * worse than one that looks switched off.
	 */
	disabled: boolean
}

/** Green, and a plus: the page answers, and a click adds it to this chat. */
export const BADGE_ELSEWHERE: BadgeSpec = {
	text: '+',
	color: '#1e8e3e',
	title: 'Connected, not in this chat: click to add this page',
	disabled: false,
}

/**
 * Green, and a tick: this document answers and the chat already holds it.
 *
 * The wording is deliberately about *reading* and about *this chat*. A tick once meant "the
 * page is connected to the chat", which a reader took for "the page is in the chat" — and
 * following a link inside a site left that true while the chat held an older document. Both
 * facts are now in the tooltip, because one glyph cannot carry them.
 */
export const BADGE_LIVE: BadgeSpec = {
	text: '✓',
	color: '#1e8e3e',
	title: 'In this chat, connected: the chat can read this page as it is now',
	disabled: false,
}

/**
 * Orange, and a tick: the chat holds this page, but only as a capture.
 *
 * The honest state after a navigation on a site that was never granted. The tick stays because
 * the chat does hold the page; the colour is what says today's version is not readable.
 */
export const BADGE_CAPTURE: BadgeSpec = {
	text: '✓',
	color: '#e8710a',
	title: 'In this chat as the copy you added, but not connected: a click connects this page',
	disabled: false,
}

/** Orange, and a plus: a click on this tab adds the page. */
export const BADGE_MISSING: BadgeSpec = {
	text: '+',
	color: '#e8710a',
	title: 'Click to add this page to the chat',
	disabled: false,
}

/**
 * No badge, and a disabled button: there is nothing here to add.
 *
 * A browser page, an extension page, a PDF. The tooltip stays, because a dimmed icon that
 * explains nothing is a puzzle; the badge text does not, because every glyph on this button
 * means "there is a page here" and this is the one tab where there is not.
 */
export const BADGE_UNREADABLE: BadgeSpec = {
	text: '',
	color: '#5f6368',
	title: 'Local Browser AI cannot read this page',
	disabled: true,
}

const SPECS: Record<BridgeBadge, BadgeSpec> = {
	live: BADGE_LIVE,
	elsewhere: BADGE_ELSEWHERE,
	capture: BADGE_CAPTURE,
	missing: BADGE_MISSING,
	unreadable: BADGE_UNREADABLE,
}

/**
 * What to paint, from the two facts the worker has.
 *
 * A separate function because this is the rule, and it is the only one: everything else in the
 * worker is bookkeeping around it. Making it total — every combination has an answer — is what
 * keeps a tab from being left with an old badge after a navigation.
 */
export function badgeState(page: BadgeFacts): BridgeBadge {
	if (!page.readable) return 'unreadable'
	if (page.live) return page.member ? 'live' : 'elsewhere'
	return page.member ? 'capture' : 'missing'
}

export function badgeFor(state: BridgeBadge): BadgeSpec {
	return SPECS[state]
}
