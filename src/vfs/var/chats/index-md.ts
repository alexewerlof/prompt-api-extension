import { chatSegment, CHAT_ROOT } from '../../../core/fs/locations'
import type { ChatHeader } from '../../../core/log/events'

/**
 * `/var/chats/index.md` — the chats, one line each.
 *
 * The only file `/var/chats` renders beside the chat directories, because the directories are
 * real (they are the shell's working directories) and nothing has to be written to keep a list
 * current.
 */
export function chatIndex(headers: ChatHeader[]): string {
	if (headers.length === 0) return '# Chats\n\nNo stored chats yet.\n'
	const lines = headers.map(
		(header) =>
			`- ${new Date(header.lastMessageAt).toISOString().slice(0, 10)} — ${header.title || '(untitled)'} — ${chatSegment(header.id)} — ${header.messageCount} messages`,
	)
	return `# Chats\n\nThe name after the title is the directory under ${CHAT_ROOT}.\n\n${lines.join('\n')}\n`
}
