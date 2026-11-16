import type { Conversation } from '../../core/types'
import { openTabsStore } from '../browser'
import { conversationStore } from '../chat'
import { listConversations } from '../database'
import { ensureChatDirectory, initFilesystem } from './fs'
import { readRuntimeFacts } from './runtime'
import { filesystemContext, setFilesystemContext } from './providers'

/**
 * Keeps the filesystem's view of the world current.
 *
 * The tree itself is stored, but three things it shows are not: the working directory, the chat
 * transcript and the list of open tabs. This is the one place that pushes them, so a rendered
 * file is never a copy and can never be stale — `transcript.md` is rebuilt from the conversation
 * on every read rather than written once per streaming token.
 */

let syncedChatId: string | null = null

export async function initFilesystemState(): Promise<void> {
	await initFilesystem()
	// `/proc` reports what the browser will say, so it is read once here rather than on every
	// listing — a storage estimate per `ls` would be a cost with no benefit.
	setFilesystemContext({ ...filesystemContext(), ...(await readRuntimeFacts()) })
	void adoptConversation(conversationStore.get())
	conversationStore.subscribe(() => syncConversation())
	openTabsStore.subscribe(() => syncTabs())
}

function syncConversation(): void {
	const conversation = conversationStore.get()
	if (conversation.id === syncedChatId) {
		// Same chat, new content: the transcript and summary are rendered from this record, so
		// replacing it is all a token flush has to do.
		setFilesystemContext({ ...filesystemContext(), conversation })
		return
	}
	void adoptConversation(conversation)
}

async function adoptConversation(conversation: Conversation): Promise<void> {
	syncedChatId = conversation.id
	await ensureChatDirectory(conversation.id)
	setFilesystemContext({
		...filesystemContext(),
		conversationId: conversation.id,
		conversation,
		chats: await listConversations(),
	})
}

function syncTabs(): void {
	setFilesystemContext({ ...filesystemContext(), tabs: openTabsStore.get() })
}
