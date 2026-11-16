/**
 * The Markdown view: the page that converts a captured tab and shows it as markdown.
 *
 * Two sides share this contract — the worker, which opens the tab, and the viewer page,
 * which reads its own URL — so neither may invent the parameter name or the page path.
 * Pure: nothing here touches `chrome.*` or the DOM.
 */

/** The extension page the viewer is served from. */
export const MARKDOWN_VIEW_PAGE = 'markdown-view.html'

/** The query parameter naming the tab to convert. */
const TAB_PARAM = 'tab'

/**
 * Where to open the viewer for a tab, relative to the extension root.
 *
 * The tab id is the whole handoff: the viewer re-runs the same extraction the chat runs,
 * so nothing else has to be carried across, and a capture stored in `storage.session`
 * (a megabyte of HTML with a TTL and a cleanup) is not needed.
 */
export function markdownViewPath(tabId: number): string {
	return `${MARKDOWN_VIEW_PAGE}?${TAB_PARAM}=${tabId}`
}

/** The tab the viewer was opened for, or `undefined` when its URL names none. */
export function parseMarkdownTabId(search: string): number | undefined {
	const raw = new URLSearchParams(search).get(TAB_PARAM)
	if (!raw) return undefined
	if (!/^\d+$/.test(raw)) return undefined
	const tabId = Number(raw)
	// Chrome numbers tabs from 1; 0 is a valid id in the shim only, and `-1` means "none".
	return Number.isSafeInteger(tabId) && tabId > 0 ? tabId : undefined
}
