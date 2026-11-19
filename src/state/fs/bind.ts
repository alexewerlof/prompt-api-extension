import { openTabsStore } from '../browser'
import { conversationStore } from '../chat'
import { listChatHeaders } from '../db/chats'
import { initFilesystem, reconcileChatDirectories } from './fs'
import { readRuntimeFacts } from './runtime'
import { filesystemContext, setFilesystemContext } from './providers'

/**
 * Keeps the filesystem's view of the world current.
 *
 * Only two things are pushed here, and neither is a document: the working directory (the open
 * chat's id) and the list of open tabs. `transcript.md`, `history.jsonl` and the chat's `pages/`
 * are read from the database on every listing, so there is no copy that could go stale and
 * nothing to write per token.
 */

let syncedChatId: string | null = null

export async function initFilesystemState(): Promise<void> {
	await initFilesystem()
	// One directory per stored chat, so the shell's working directory exists before a command
	// runs in it — and a chat deleted elsewhere does not leave its directory behind.
	await reconcileChatDirectories((await listChatHeaders()).map((header) => header.id))
	// `/proc` reports what the browser will say, so it is read once here rather than on every
	// listing — a user-agent probe per `ls` would be a cost with no benefit.
	setFilesystemContext({ ...filesystemContext(), ...(await readRuntimeFacts()) })
	syncConversation()
	conversationStore.subscribe(() => syncConversation())
	openTabsStore.subscribe(() => syncTabs())
}

function syncConversation(): void {
	const conversation = conversationStore.get()
	// A run commits the store many times a second; only a different chat changes the tree.
	if (conversation.id === syncedChatId) return
	syncedChatId = conversation.id
	setFilesystemContext({ ...filesystemContext(), conversationId: conversation.id })
}

function syncTabs(): void {
	setFilesystemContext({ ...filesystemContext(), tabs: openTabsStore.get() })
}
