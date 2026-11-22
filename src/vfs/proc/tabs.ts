/**
 * `/proc/tabs` — the open tabs, metadata only.
 *
 * The one thing that comes free: the `tabs` permission already carries every open tab's URL,
 * title, favicon, window, position, load status, group and opener, so a model can answer "you
 * have the pricing page open in another tab" with no capture and no grant. Content is still an
 * attach, and nothing here may blur the two.
 *
 * A tab is a **record**, so it is one file, not a little directory: three files would cost three
 * reads and three names for what the model wants whole. Every key is written, `null` where Chrome
 * reported nothing, so two reads differ only where the tab did.
 */

/**
 * A tab's load state, in `chrome.tabs.Tab.status`'s own words.
 *
 * `unloaded` is Chrome having discarded the page to save memory, which a tab that is simply
 * still loading never reports — and it is the one value that says a read would have to reload it.
 */
export type TabStatus = 'loading' | 'complete' | 'unloaded'

/** One open tab, as `/proc/tabs` reports it. */
export interface TabEntry {
	/** Chrome's tab id, which is also the file name. */
	id: number
	/** The window the tab is in. A tab can move between windows; it never changes chat. */
	windowId: number
	/** Position in that window's strip, 0-based: the only field that states the tab order. */
	index: number
	url: string
	title: string
	/** The tab is the one showing in its window. */
	active: boolean
	/** Whether the page has loaded, is still loading, or was unloaded to save memory. */
	status: TabStatus
	/** The tab group the user put it in, or `null` when it is ungrouped. */
	groupId: number | null
	/** The tab that opened this one, or `null` when nothing did. */
	openerTabId: number | null
	/** The favicon address, or `null` when Chrome reported none. */
	icon: string | null
	/**
	 * When the tab was last the visible one, in ms since the epoch; `0` when Chrome does not say.
	 *
	 * Also the file's own modification time: a tab's only write is an access, so the timestamp
	 * column is where it belongs and the JSON does not repeat it.
	 */
	lastAccessed: number
}

/** The suffix of one tab's file. A tab is a record, so it is one file, not a little directory. */
export const TAB_SUFFIX = '.json'

/** The file a tab is read at, e.g. `7.json`. */
export function tabFileName(id: number): string {
	return `${id}${TAB_SUFFIX}`
}

/**
 * One tab as JSON, pretty-printed so a reader can scan it and `grep` can match a line.
 *
 * Key order is fixed, and a group or an opener Chrome never reported is `null` rather than
 * absent: the file a model re-reads should differ only where the tab did.
 */
export function renderTab(tab: TabEntry): string {
	return `${JSON.stringify(
		{
			id: tab.id,
			windowId: tab.windowId,
			index: tab.index,
			url: tab.url,
			title: tab.title,
			active: tab.active,
			status: tab.status,
			groupId: tab.groupId,
			openerTabId: tab.openerTabId,
			icon: tab.icon,
		},
		null,
		2,
	)}\n`
}
