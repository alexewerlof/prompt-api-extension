import { openTabsStore, refreshOpenTabs } from '../browser'
import { loadConversation, listConversations } from '../database'
import { readOpenChatId } from '../panel-state'
import { ensureChatDirectory, initFilesystem } from './fs'
import { readRuntimeFacts } from './runtime'
import { filesystemContext, setFilesystemContext } from './providers'

/**
 * The filesystem's view of the world, for the file explorer.
 *
 * Deliberately *not* `bind.ts`: that one imports `chat.ts` to follow the conversation store, and
 * `chat.ts` pulls in the AI SDK and every provider adapter. A diagnostic page has no business
 * paying for those, so this binds the same three things from where they actually live — the last
 * open chat in `ui-state.v1`, the stored conversations, and the tabs Chrome exposes.
 *
 * The consequence to know: this page shows the chat that was open when the panel last closed, not
 * whichever chat the panel happens to be streaming into. That is the honest view for a page in
 * another tab, and it is why `transcript.md` is rendered on read rather than copied.
 */
export async function initExplorerFilesystem(): Promise<void> {
	await initFilesystem()

	const [conversationId, chats, tabs] = await Promise.all([readOpenChatId(), listConversations(), refreshOpenTabs()])
	const conversation = conversationId ? await loadConversation(conversationId) : null
	if (conversation) await ensureChatDirectory(conversation.id)

	setFilesystemContext({
		...(await readRuntimeFacts()),
		conversationId: conversationId ?? undefined,
		conversation,
		chats,
		tabs,
	})

	openTabsStore.subscribe(() => setFilesystemContext({ ...filesystemContext(), tabs: openTabsStore.get() }))
}
