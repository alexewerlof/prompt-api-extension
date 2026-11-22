import { renderFrontmatter } from '../../core/fs/frontmatter'
import type { PageSnapshot } from '../../core/types'

/**
 * `/live/<handle>.md` and `/live/tab.md` — the pages as they are now.
 *
 * A page block is frozen at capture, because a past turn is never rewritten. That is right for
 * the transcript and wrong for the page: a user asking "what does it say today" would otherwise
 * have to add the page again. So the live page is a *file*, rendered on read from the tab, and
 * the shell reads it exactly as it reads a capture.
 */

/** The page as it is now, with the moment it was read. */
export interface LivePage {
	markdown: string
	title?: string
	readAt: number
}

/**
 * What the file says when the page is gone.
 *
 * Said in the document rather than in the frontmatter alone, because the model may `toc -s`
 * straight past the frontmatter: a block that silently held the capture while the question
 * was about today would be the worst kind of wrong answer — plausible and stale.
 */
const STALE_NOTE =
	'This is the capture, not the page as it is now: its tab is closed, or the page is not connected to the chat. Press the extension icon on the page to connect it again.'

/** What `/live/tab.md` says where the page on screen is not connected. */
const DISCONNECTED_NOTE =
	'The page on screen is not connected, so it cannot be read right now. Press the extension icon on the page to connect it, or ask the user to add the page to the chat.'

/**
 * The file's text: its provenance in frontmatter, then the markdown a reader can use.
 *
 * `live: false` is deliberately not an error. A tool call, a restore or a second surface can
 * read this path a moment after the tab closed, and handing back the capture with the reason
 * is more useful than handing back nothing — and it says which one it is, which is the part
 * that matters.
 */
export function renderLiveDocument(page: PageSnapshot, live: LivePage | null): string {
	const frontmatter = {
		url: page.url,
		title: page.title,
		page: page.handle,
		live: live !== null,
		...(live ? { read: new Date(live.readAt).toISOString() } : {}),
		captured: new Date(page.capturedAt).toISOString(),
	}
	const body = live ? live.markdown : `${STALE_NOTE}\n\n${page.markdown}`
	return renderFrontmatter(frontmatter, body)
}

/**
 * The page on screen, as a document.
 *
 * There is no capture to fall back to, so a page that is not connected says exactly that:
 * the promise this file makes is "the page in front of you", and a stale body would quietly
 * break it. The address is the tab's own, which is how a reader can tell that this document
 * is not the one the chat captured earlier.
 */
export function renderLiveTabDocument(tab: { url: string; title: string }, live: LivePage | null): string {
	return renderFrontmatter(
		{
			url: tab.url,
			title: live?.title || tab.title,
			live: live !== null,
			...(live ? { read: new Date(live.readAt).toISOString() } : {}),
		},
		live ? live.markdown : DISCONNECTED_NOTE,
	)
}
