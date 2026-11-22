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

import { isHttpUrl } from '../../core/util'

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

/**
 * The fields of a `chrome.tabs.Tab` that this record keeps.
 *
 * A structural type rather than `chrome.tabs.Tab`, so the mapping is a pure function a test can
 * call with a plain object — and so the module reads as the record's definition rather than as an
 * extension of the browser's.
 */
export interface TabLike {
	id?: number
	windowId: number
	index?: number
	url?: string
	title?: string
	active?: boolean
	status?: string
	groupId?: number
	openerTabId?: number
	favIconUrl?: string
	lastAccessed?: number
}

/** `chrome.tabs.TAB_GROUP_ID_NONE`, spelled out so a shim without the constant still works. */
const TAB_GROUP_NONE = -1

/**
 * One open tab as the record `/proc/tabs` reports, or `null` for a tab that has no page to name.
 *
 * **One mapping for every reader.** The panel's own store, the worker's `tabs.list` RPC and the
 * harness document (which has no `tabs` API and asks the worker) all describe a tab through this
 * function, because the moment two of them map it, a tab has a title in one file and `null` in
 * another — and `/proc/tabs` is a file the model compares between two reads.
 *
 * A tab with no id, or with a URL that is not a page (an extension page, `about:blank`,
 * `chrome://`), is not a record: nothing may read it, so listing it would be a directory of
 * things that cannot be opened.
 */
export function describeTab(tab: TabLike): TabEntry | null {
	if (tab.id === undefined) return null
	if (!tab.url || !isHttpUrl(tab.url)) return null
	return {
		id: tab.id,
		windowId: tab.windowId,
		index: tab.index ?? 0,
		url: tab.url,
		title: tab.title || tab.url,
		active: Boolean(tab.active),
		status: (tab.status as TabStatus | undefined) ?? 'complete',
		// A tab the user has not grouped is `-1`; the record says `null`, because an id of -1 is
		// a sentinel rather than a group that happens to exist.
		groupId: tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE ? null : tab.groupId,
		openerTabId: tab.openerTabId ?? null,
		icon: tab.favIconUrl || null,
		// Chrome 121+ reports it; older builds, and the test shim, do not.
		lastAccessed: tab.lastAccessed ?? 0,
	}
}

/** Every readable tab, in id order, which is the order `/proc/tabs` lists them in. */
export function describeOpenTabs(tabs: readonly TabLike[]): TabEntry[] {
	const entries: TabEntry[] = []
	for (const tab of tabs) {
		const entry = describeTab(tab)
		if (entry) entries.push(entry)
	}
	return entries.sort((a, b) => a.id - b.id)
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
