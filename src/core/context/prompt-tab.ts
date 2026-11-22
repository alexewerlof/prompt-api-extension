/**
 * The note that names the tab the user was looking at when they sent a prompt.
 *
 * A side panel cannot see the page beside it, so without this the model has no idea what
 * "what am I looking at?" or "is this a good deal?" refers to. The note is the cheap half of
 * a page: its title and URL, never its text. A page the chat already holds is named by its
 * handle instead, which turns "add that page" into one ordinary read.
 *
 * It rides the user turn and is stored with it. In the system prompt a tab switch would move
 * every token after it, which is exactly the cached prefix the append-only design protects.
 */

import type { PromptTab } from '../types'
import { isLivePath, livePath, liveTabPath } from '../fs/live'

/** Heading of the static note in the system prompt, beside `## MCP tools`. */
export const OPEN_TAB_HEADER = '## Open tab'

/** A title is a label; anything longer is a page that put its body text in its title. */
const MAX_TITLE_CHARS = 80
/** Long enough for a real address, short enough that a query string cannot arrive whole. */
const MAX_URL_CHARS = 300

/**
 * One line, with the brackets the note itself is built from removed.
 *
 * The title and URL are the page's, not ours, so a title carrying `]` could close the note
 * early and leave the rest of it looking like prose from the user.
 */
function oneLine(value: string, limit: number): string {
	const flat = value.replace(/\[|\]/g, ' ').replace(/\s+/g, ' ').trim()
	if (flat.length <= limit) return flat
	return `${flat.slice(0, limit).trimEnd()}…`
}

/**
 * The line the model reads in place of the page.
 *
 * One clause a small model can act on, naming the handle when the chat already holds the
 * page, so reading it needs no second question. A page from the same site is named too:
 * it is the cheap answer when the user is on a sibling page of one already here.
 */
export function renderPromptTab(tab: PromptTab): string {
	const title = oneLine(tab.title, MAX_TITLE_CHARS) || '(untitled)'
	const url = oneLine(tab.url, MAX_URL_CHARS)
	const read = tab.liveFile ? `, reading ${tab.liveFile}` : ''
	const place = tab.pageHandle
		? `in this chat as ${tab.pageHandle}${read}`
		: tab.siteHandle
			? `not in this chat; ${tab.siteHandle} is from the same site`
			: `not in this chat${read}`
	return `[Open tab: "${title}" ${url} — ${place}]`
}

/**
 * The paragraph that explains the note.
 *
 * Sent with every request, so it stays short and says only what the line itself cannot
 * carry: that the page is not in the conversation, and what to do about it. Without tools
 * the only honest option is to ask the user, so the `read_page` path is left out rather
 * than described and refused.
 */
export function describeOpenTabHint(options: { toolsEnabled: boolean }): string {
	const lines = [
		OPEN_TAB_HEADER,
		'A user message may carry a line naming the tab the user was looking at when they sent it. That page is not part of the conversation unless the line names its page handle.',
	]
	if (options.toolsEnabled) {
		lines.push(
			'When the line names a handle, that page’s block in the conversation names the file it is read at: `toc -s "## Heading" <path>` for a section, or `toc <path>` for its headings.',
			// The live file is the reason a page does not have to be added twice: the block is a
			// capture, and this is the page as it is now.
			`A line that also says \`reading ${livePath('p1')}\` means the page is connected: that file is its text as it is *now*, read with the shell like any other document. ${liveTabPath()} is the same thing for the page on screen when the chat does not hold it, so use it when the question is about the page in front of the user at this moment.`,
			// The cheap answer comes first, because a small model reads "you know only the title
			// and URL" as a gap to close: asked what the user was looking at, it opened the page
			// and spent an approval on a question the line above already answered. Measured on a
			// 4B model: a read_page call and a modal before, one sentence after.
			'Otherwise its title and URL answer "what page is this?" on their own. Use `read_page` with that `url` only when the answer needs its text; it opens the page and asks the user to allow it. Ask the user to add the page instead if they would rather keep it in the chat.',
			// The same-site page is related, not the same: reading it instead of the open tab is
			// the wrong source, which is the failure this sentence exists to prevent.
			'A page it names as being from the same site is a different page, so read it only if it answers the question.',
		)
	} else {
		lines.push('You cannot open pages, so ask the user to add it to the chat when you need its contents.')
	}
	return lines.join('\n')
}

/**
 * Read a stored note back, dropping anything that would render a broken line.
 *
 * A chat is replayed verbatim on every later turn, so one malformed entry would otherwise be
 * sent for the rest of the conversation.
 */
export function normalizePromptTab(value: unknown): PromptTab | undefined {
	if (!value || typeof value !== 'object') return undefined
	const record = value as Partial<PromptTab>
	if (typeof record.title !== 'string' || typeof record.url !== 'string') return undefined
	const url = record.url.trim()
	if (!url) return undefined
	const tab: PromptTab = { title: record.title, url }
	// A live file is validated, not trusted: a note that named an arbitrary path would be a way
	// to read anything on the tree with `cat`, and a chat is replayed verbatim for ever.
	const liveFile = typeof record.liveFile === 'string' && isLivePath(record.liveFile) ? record.liveFile : undefined
	const handle = handleOf(record.pageHandle)
	// The exact page wins: a note that names both would offer a related page as the better
	// source for a page the chat demonstrably holds.
	if (handle) return liveFile ? { ...tab, pageHandle: handle, liveFile } : { ...tab, pageHandle: handle }
	const site = handleOf(record.siteHandle)
	if (site) return { ...tab, siteHandle: site }
	return liveFile ? { ...tab, liveFile } : tab
}

/** A handle worth naming, or nothing: `p` alone would read as a page that cannot exist. */
function handleOf(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined
	const handle = value.trim()
	return /^p\d+$/.test(handle) ? handle : undefined
}
