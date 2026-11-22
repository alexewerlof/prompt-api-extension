import { chatSegment, CHAT_ROOT, PAGE_DIR, PASTE_DIR } from '../../core/fs/locations'
import type { ProviderEntry } from '../../core/fs/types'
import type { ChatHeader } from '../../core/log/events'
import { foldChat } from '../../core/log/fold'
import { renderChatJsonl } from '../../core/log/jsonl'
import { attachmentSegments } from '../../core/fs/library'
import { treeEntries } from '../../vfs/tree'
import { chatIndex } from '../../vfs/var/chats/index-md'
import { renderTranscript } from '../../vfs/var/chats/transcript'
import { pageFileEntry } from '../../vfs/var/chats/pages/entry'
import { allPages } from '../database'
import { listChatHeaders, readChatRows } from '../db/chats'

/**
 * `/var/chats` and everything below it, read from the chat log.
 *
 * Every stored chat has a directory — not just the open one — and every file in it is a view of
 * the database rather than a copy: `history.jsonl` is the log itself, `transcript.md` is the fold
 * of it, and `pages/` and `pastes/` are the chat's page records. Nothing is written at capture
 * time, so the panel and the explorer cannot disagree about what a chat holds: they read the same
 * rows.
 */
export async function chatEntries(dir: string): Promise<ProviderEntry[]> {
	if (!dir.startsWith(CHAT_ROOT)) return []
	const headers = await listChatHeaders()
	if (dir === CHAT_ROOT) {
		// The chat directories themselves are real (they are the shell's working directories); only
		// the index is rendered, because nothing has to be written to keep it current.
		const at = headers.reduce((newest, header) => Math.max(newest, header.updatedAt), 0)
		return [{ name: 'index.md', kind: 'file', text: chatIndex(headers), mode: 0o440, at }]
	}
	const [segment, ...rest] = dir.slice(CHAT_ROOT.length + 1).split('/')
	const header = headers.find((entry) => chatSegment(entry.id) === segment)
	if (!header) return []
	if (rest.length === 0) return chatDirectoryEntries(header)
	if (rest[0] !== PAGE_DIR && rest[0] !== PASTE_DIR) return []
	return attachmentEntries(header.id, rest)
}

/**
 * The files of one chat.
 *
 * None of them is rendered here. `ls` needs a name, a mode and a date, and both documents come
 * from the same log: producing them for a listing would fold a whole chat every time a directory
 * is listed — which is once per keystroke in the shell, and once per click in the explorer. So
 * each states what it can (the log's size is exact, because the writer counts its lines) and
 * renders when someone actually reads it.
 */
function chatDirectoryEntries(header: ChatHeader): ProviderEntry[] {
	const entries: ProviderEntry[] = [
		{
			name: 'history.jsonl',
			kind: 'file',
			mode: 0o440,
			at: header.updatedAt,
			size: header.bytes,
			read: async () => renderChatJsonl(await readChatRows(header.id)),
		},
		{
			name: 'transcript.md',
			kind: 'file',
			mode: 0o440,
			at: header.updatedAt,
			read: async () => {
				const rows = await readChatRows(header.id)
				return renderTranscript(
					foldChat(
						header,
						rows.map((row) => row.event),
					),
				)
			},
		},
	]
	if (header.summary) {
		// The summary is already a string on the header, so it is cheaper to hand over than to defer.
		entries.push({
			name: 'summary.md',
			kind: 'file',
			text: header.summary.text,
			mode: 0o440,
			at: header.summary.createdAt,
		})
	}
	entries.push({ name: PAGE_DIR, kind: 'dir' }, { name: PASTE_DIR, kind: 'dir' })
	return entries
}

/**
 * One chat's attachments, at any depth below `pages/` or `pastes/`.
 *
 * A capture is named by the address it came from, so its directories are the host and the URL's
 * path. They are rendered on demand rather than created: nothing is stored for them, and a page
 * that leaves the chat takes its directories with it.
 */
async function attachmentEntries(conversationId: string, dir: readonly string[]): Promise<ProviderEntry[]> {
	const pages = (await allPages()).filter((page) => page.conversationId === conversationId)
	return treeEntries(
		pages.map((page) => ({ segments: attachmentSegments(page), file: pageFileEntry(page) })),
		dir,
	)
}
