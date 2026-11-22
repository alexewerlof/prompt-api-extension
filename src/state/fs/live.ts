import { LIVE_TAB_FILE, liveFileName } from '../../core/fs/live'
import { LIVE_DIR } from '../../core/fs/locations'
import type { ProviderEntry } from '../../core/fs/types'
import { sameDocument } from '../../core/page-url'
import { renderLiveDocument, renderLiveTabDocument } from '../../vfs/live/document'
import { currentPageTab, readLivePage } from '../browser'
import { allPages } from '../database'
import { filesystemContext } from './context'

/**
 * The open chat's pages as they are right now, plus the page on screen.
 *
 * A page block is frozen at capture, so the page as it is *today* is a file here rather than a
 * rewriting of a turn. The listing costs nothing: names come from the records, and the text is
 * produced only when someone opens the file — which is when the tab has to be asked.
 *
 * `tab.md` is the second question: "the page in front of me, now". It is a different document as
 * soon as the user follows a link, so it is named by the tab rather than by a handle, and it is
 * absent when the tab on screen is already one the chat holds — there, its own handle file is the
 * answer, and two names for one page would invite a second read.
 *
 * A file whose tab is gone still reads. It falls back to the capture and says `live: false` in its
 * frontmatter, because a race between a question and a navigation must not leave the model with
 * nothing — and a stale answer that says it is stale is the honest one.
 */
export async function liveEntries(dir: string): Promise<ProviderEntry[]> {
	const conversationId = filesystemContext().conversationId
	if (!conversationId || dir !== LIVE_DIR) return []
	const pages = (await allPages()).filter((page) => page.conversationId === conversationId && page.kind !== 'paste')
	const entries = pages.map((page): ProviderEntry => ({
		name: liveFileName(page.handle),
		kind: 'file',
		mode: 0o440,
		// Nothing is counted without producing it: the text only exists once the tab answers.
		size: 0,
		read: async () => {
			const live = await readLivePage(page.url)
			return renderLiveDocument(
				page,
				live ? { markdown: live.page.markdown, title: live.page.title, readAt: live.readAt } : null,
			)
		},
	}))

	const tab = await currentPageTab()
	if (tab && !pages.some((page) => sameDocument(page.url, tab.url))) {
		entries.push({
			name: LIVE_TAB_FILE,
			kind: 'file',
			mode: 0o440,
			size: 0,
			read: async () => {
				const live = await readLivePage(tab.url)
				return renderLiveTabDocument(
					tab,
					live ? { markdown: live.page.markdown, title: live.page.title, readAt: live.readAt } : null,
				)
			},
		})
	}
	return entries
}
