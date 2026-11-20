import { formatBytes } from './util'

/**
 * What one chat costs, as the chats drawer states it.
 *
 * The figure exists to answer one question — "what do I free by deleting this chat?" — so it
 * counts the bytes a delete really removes, and nothing else:
 *
 *   - the log, whose size the writer counts (`ChatHeader.bytes`, exactly the length of
 *     `history.jsonl`);
 *   - the compacted summary, a string on the header (`summary.md`);
 *   - every attachment, each one record with its own `totalChars` (`pages/**`, `pastes/**`).
 *
 * The two files a chat directory renders from those records are deliberately not counted.
 * `transcript.md` is a fold of the log — counting it would count the chat twice — and
 * `history.jsonl` is the log itself. That is also why a listing prints `0` for a file it can
 * only size by producing it: a figure that is a function of another figure is not a size.
 *
 * Sizes are UTF-16 code units, not bytes, because that is what every counter in the database
 * holds; `formatBytes` is the one spelling of a size in the app, and the approximation is far
 * inside the width of a rounded "212 KB".
 */
export interface ChatFootprint {
	/** Messages in the transcript, which is what a chat's own bulk is made of. */
	messages: number
	/** Captured pages the chat holds; a search result the model captured counts too. */
	pages: number
	/** Pasted texts the chat holds. */
	pastes: number
	/** Characters stored for this chat: its log, its summary and every attachment. */
	chars: number
}

/** The files a chat owns: one document per attachment, and nothing else. */
function fileCount(footprint: ChatFootprint): number {
	return footprint.pages + footprint.pastes
}

/** `1 message`, `8 messages` — every word this counts takes a plain `s`. */
function count(value: number, singular: string): string {
	return `${value} ${singular}${value === 1 ? '' : 's'}`
}

/**
 * The drawer row's second line, after the relative time: `8 messages · 4 files · 212 KB`.
 *
 * The file count is left out when there are none, because a chat that holds no attachments is
 * the common case and `0 files` would be a line spent on nothing. The size is always shown: it
 * is the figure the line exists for, and `0 B` for a chat nothing has been written to is true.
 */
export function describeChatFacts(footprint: ChatFootprint): string {
	const parts = [count(footprint.messages, 'message')]
	const files = fileCount(footprint)
	if (files > 0) parts.push(count(files, 'file'))
	parts.push(formatBytes(footprint.chars))
	return parts.join(' · ')
}

/**
 * The same line, spelled out: what the bag of files is made of and what the size is.
 *
 * The row states `4 files` because that is what one line has room for; the tooltip names the
 * pages and pastes, since a user deciding what to delete wants to know which. `stored` is the
 * word that keeps the figure honest — it is the bytes a delete frees, not the size of the
 * chat's rendered transcript.
 */
export function describeChatFactsTitle(footprint: ChatFootprint): string {
	const parts = [count(footprint.messages, 'message')]
	const kinds: string[] = []
	if (footprint.pages > 0) kinds.push(count(footprint.pages, 'page'))
	if (footprint.pastes > 0) kinds.push(count(footprint.pastes, 'paste'))
	if (kinds.length > 0) parts.push(kinds.join(', '))
	parts.push(`${formatBytes(footprint.chars)} stored`)
	return parts.join(' · ')
}
