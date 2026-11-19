import { openTabsStore, refreshOpenTabs } from '../browser'
import { listChatHeaders } from '../db/chats'
import { readOpenChatId } from '../panel-state'
import { initFilesystem, reconcileChatDirectories } from './fs'
import { readRuntimeFacts } from './runtime'
import { filesystemContext, setFilesystemContext } from './providers'

/**
 * The filesystem's view of the world, for the file explorer.
 *
 * Deliberately *not* `bind.ts`: that one imports `chat.ts` to follow the conversation store, and
 * `chat.ts` pulls in the AI SDK and every provider adapter. A diagnostic page has no business
 * paying for those.
 *
 * What it binds is now only the two facts a projection cannot derive: which chat the panel was
 * showing (the shell's working directory) and the tabs Chrome exposes. Every chat directory,
 * every `history.jsonl` and every page file is read from the database per listing, so the page
 * in another tab can never disagree with the panel about what a chat holds.
 */
export async function initExplorerFilesystem(): Promise<void> {
	await initFilesystem()
	await reconcileChatDirectories((await listChatHeaders()).map((header) => header.id))

	const [conversationId, tabs] = await Promise.all([readOpenChatId(), refreshOpenTabs()])
	setFilesystemContext({
		...(await readRuntimeFacts()),
		conversationId: conversationId ?? undefined,
		tabs,
	})

	openTabsStore.subscribe(() => setFilesystemContext({ ...filesystemContext(), tabs: openTabsStore.get() }))
}
