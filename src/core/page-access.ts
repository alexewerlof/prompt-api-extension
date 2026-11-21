import type { PageSource } from './types'

/**
 * What the box above the composer is asking about.
 *
 * `confirm` is the composer's add button: nothing has been asked of Chrome yet. The box
 * exists so the choice between a permanent grant and reading just this page is made by
 * the user, rather than by a modal that appears before they know what it is for.
 *
 * `waiting` is a capture parked until its site is granted — a tab a tool opened, or the
 * tool card's own button after that click's gesture was spent. A tool call stays open
 * until this is answered, so the wording has to say how to answer it from the browser's
 * own UI as well.
 *
 * `update` is the toolbar button pressed on a page the chat already holds. The click is
 * ambiguous — the page is here, and the user pressed the button — so the panel asks instead
 * of guessing, and the two answers are both ordinary page operations: replace this chat's
 * copy, or keep it and add the version on screen beside it.
 */
export type PageAccessRequest =
	| { kind: 'confirm'; tabId: number; url: string }
	| { kind: 'waiting'; tabId: number; url: string; chip: boolean; source?: PageSource }
	| {
			kind: 'update'
			tabId: number
			url: string
			/** The handle the page already has in this chat, e.g. `p1`. */
			pageHandle: string
			/**
			 * Whether the copy may be replaced. False once a turn carries its block: a page in
			 * the transcript is part of what was sent, and replacing it would rewrite history.
			 */
			canReplace: boolean
	  }

/** What one button of the box does. The panel dispatches; the wording is decided here. */
export type PageAccessChoice = 'continue' | 'cancel' | 'replace' | 'copy'

export interface PageAccessCopy {
	/** The sentence the box shows. */
	message: string
	/**
	 * Whether the permanent grant is the route to recommend here.
	 *
	 * It is for a search: a model that cannot read its own search results is not much of
	 * an agent, and the same engine is used again on the next question. Every other page
	 * is one the user happened to be on, so the temporary read is the default.
	 */
	recommendPermanent: boolean
	/** The buttons, in the order they are drawn. Exactly one is primary. */
	choices: Array<{ choice: PageAccessChoice; label: string; primary: boolean }>
}

/** The box's buttons, shared so a scenario and the panel cannot drift apart. */
export const PAGE_ACCESS_LABELS = {
	continue: 'Continue',
	cancel: 'Cancel',
	replace: 'Replace',
	copy: 'Add a copy',
	version: 'Add a new version',
} as const

/**
 * What a page add reads where nothing can be captured.
 *
 * The panel also opens as a plain web page — the e2e harness and `npm run serve` both reach it
 * there — and the one thing that page cannot do is see a tab, because there is no service worker
 * to ask. The chat, the shell and the files still work, and framing the add as *broken* would
 * blame the wrong thing: it is a capability that is absent, not a failure.
 *
 * One sentence per surface, here beside `describePageAccess`, because all three names the same
 * missing piece and a copy written in a component is a copy that drifts.
 */
export const PAGE_CAPTURE_UNAVAILABLE = {
	strip: 'Page capture needs the browser extension. Chats, the shell and your files work here.',
	addTitle: 'Adding pages needs the browser extension',
	empty: 'Type a question below. Chats, the shell and your files work here, but adding a page needs the browser extension.',
} as const

/** The tooltip on the composer's add button: what a click would capture, or why it cannot. */
export function describeAddTitle(tab: { title: string } | null, captureAvailable: boolean): string {
	if (!captureAvailable) return PAGE_CAPTURE_UNAVAILABLE.addTitle
	return tab ? `Add “${tab.title}” to this chat` : 'Add the page you are reading to this chat'
}

/**
 * Word the box for one request.
 *
 * `host` is passed in because this layer knows nothing about URLs' shape as browsers use
 * them: the caller already has `hostOf`. Every kind names the site, because the permanent
 * grant is per origin — allowing one page on `kaddio.com/c/test` allows the whole of
 * `kaddio.com` — and a sentence that only said "this page" would understate it.
 */
export function describePageAccess(request: PageAccessRequest, host: string): PageAccessCopy {
	if (request.kind === 'update') {
		// The green badge is what makes this click ambiguous, so the box answers the question
		// the badge raised: the page is already here, and two ordinary operations are offered.
		if (request.canReplace) {
			return {
				message: `This page is already in this chat as ${request.pageHandle}. Replace it with the version on screen, or add that version as a copy beside it?`,
				recommendPermanent: false,
				choices: [
					{ choice: 'replace', label: PAGE_ACCESS_LABELS.replace, primary: true },
					{ choice: 'copy', label: PAGE_ACCESS_LABELS.copy, primary: false },
					{ choice: 'cancel', label: PAGE_ACCESS_LABELS.cancel, primary: false },
				],
			}
		}
		return {
			message: `${request.pageHandle} is already part of this conversation, so it cannot be replaced. Add the page as it is on screen now as a new version? Its current text is readable at /live/${request.pageHandle}.md either way.`,
			recommendPermanent: false,
			choices: [
				{ choice: 'copy', label: PAGE_ACCESS_LABELS.version, primary: true },
				{ choice: 'cancel', label: PAGE_ACCESS_LABELS.cancel, primary: false },
			],
		}
	}

	if (request.kind === 'confirm') {
		return {
			message:
				`Adding the page this way gives permanent permission to read and change your data on ${host}. ` +
				'For a one-off temporary permission, right-click on the page and choose “Add to chat”, or press the ' +
				'extension icon in the Chrome toolbar instead.',
			recommendPermanent: false,
			choices: [
				{ choice: 'continue', label: PAGE_ACCESS_LABELS.continue, primary: false },
				{ choice: 'cancel', label: PAGE_ACCESS_LABELS.cancel, primary: false },
			],
		}
	}

	if (request.source === 'search') {
		return {
			message: request.chip
				? `The search results are on ${host}. Continue makes it readable permanently, so later searches need no prompt; or allow it in the address bar.`
				: `The search results are on ${host}. Continue makes it readable permanently, so later searches need no prompt.`,
			recommendPermanent: true,
			choices: [
				{ choice: 'continue', label: PAGE_ACCESS_LABELS.continue, primary: true },
				{ choice: 'cancel', label: PAGE_ACCESS_LABELS.cancel, primary: false },
			],
		}
	}

	return {
		message: request.chip
			? `To read ${host} once, choose “Add to chat” from the right-click menu or the toolbar button. The address-bar prompt makes it permanent instead.`
			: `To read ${host} once, right-click the page and choose “Add to chat”, or use the toolbar button. Continue makes it permanent instead.`,
		recommendPermanent: false,
		choices: [
			{ choice: 'continue', label: PAGE_ACCESS_LABELS.continue, primary: false },
			{ choice: 'cancel', label: PAGE_ACCESS_LABELS.cancel, primary: false },
		],
	}
}
