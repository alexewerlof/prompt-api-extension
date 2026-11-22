import { LIVE_DIR } from './locations'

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
