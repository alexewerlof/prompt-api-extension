import { renderFrontmatter } from './frontmatter'
import { LIVE_DIR } from './mounts'
import type { PageSnapshot } from '../types'

/**
 * A page as the chat reads it *now*.
 *
 * A page block is frozen at capture, because a past turn is never rewritten. That is right
 * for the transcript and wrong for the page: a user asking "what does it say today" would
 * otherwise have to add the page again. So the live page gets a place of its own — one file
 * under `/live`, rendered on read from the tab — and the shell reads it exactly as it reads a
 * capture: `toc` for the headings, `toc -s` for a section, `cat` for the text.
 *
 * Two names, because there are two questions:
 *
 * - `/live/p1.md` is a page the chat holds, as it is now. Its address is the page's own, so a
 *   tab that has navigated elsewhere does not answer for it.
 * - `/live/tab.md` is the page on screen, as it is now, whether or not the chat holds it. This
 *   is what a reader means by "this page": following a link inside a site loads a new
 *   document, and the version in front of them is readable without adding anything.
 *
 * A file is a place, not a tool: the model discovers `/live` from the open-tab note and from
 * `mount`, and pays nothing for it in the prompt. One tool per job, and reading a document
 * already has a job, a grammar and a reader.
 */

/** The name a page is read at below `/live`: its handle, so `p1` is `/live/p1.md`. */
export function liveFileName(handle: string): string {
	return `${handle}.md`
}

/** Where one page of the chat is read, as its block and the note name it. */
export function livePath(handle: string): string {
	return `${LIVE_DIR}/${liveFileName(handle)}`
}

/** The page on screen, whatever the chat holds. */
export const LIVE_TAB_FILE = 'tab.md'

export function liveTabPath(): string {
	return `${LIVE_DIR}/${LIVE_TAB_FILE}`
}

/** A path that names a live file, so a stored note can be read back without trusting it. */
const LIVE_PATH = new RegExp(`^${LIVE_DIR}/(?:p\\d+\\.md|${LIVE_TAB_FILE.replace('.', '\\.')})$`)

export function isLivePath(value: string): boolean {
	return LIVE_PATH.test(value)
}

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
