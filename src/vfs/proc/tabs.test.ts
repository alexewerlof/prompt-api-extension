import { describe, expect, it } from 'vitest'
import { describeOpenTabs, describeTab, renderTab, type TabLike } from './tabs'

/**
 * One open tab, described once.
 *
 * `/proc/tabs` is a file the model *compares between two reads* — that is the whole point of a
 * listing that costs no permission — so the mapping from `chrome.tabs.Tab` to the record has to
 * be one function. The panel's own store, the worker's `tabs.list` RPC and the harness document
 * (which has no `tabs` API at all) all go through it, and these are the facts they agree on.
 */

function tab(overrides: Partial<TabLike> = {}): TabLike {
	return {
		id: 7,
		windowId: 1,
		index: 2,
		url: 'https://example.com/pricing',
		title: 'Pricing',
		active: true,
		status: 'complete',
		groupId: -1,
		favIconUrl: 'https://example.com/favicon.ico',
		lastAccessed: 1_700_000_000_000,
		...overrides,
	}
}

describe('describeTab', () => {
	it('writes every key, so two reads differ only where the tab did', () => {
		const entry = describeTab(tab({ favIconUrl: undefined, openerTabId: undefined }))
		expect(entry).toEqual({
			id: 7,
			windowId: 1,
			index: 2,
			url: 'https://example.com/pricing',
			title: 'Pricing',
			active: true,
			status: 'complete',
			groupId: null,
			openerTabId: null,
			icon: null,
			lastAccessed: 1_700_000_000_000,
		})
	})

	it('turns the ungrouped sentinel into null, because -1 is not a group', () => {
		expect(describeTab(tab({ groupId: -1 }))?.groupId).toBeNull()
		expect(describeTab(tab({ groupId: 42 }))?.groupId).toBe(42)
	})

	it('falls back to the address as the title, and to 0 when Chrome has no clock', () => {
		const entry = describeTab(tab({ title: '', lastAccessed: undefined, index: undefined }))
		expect(entry?.title).toBe('https://example.com/pricing')
		// `lastAccessed` is also the file's mtime, and `statOfProvider` never substitutes the read
		// time — `0` is how a row with no write time says so.
		expect(entry?.lastAccessed).toBe(0)
		expect(entry?.index).toBe(0)
	})

	it('refuses a tab that is not a page, because nothing could open it', () => {
		expect(describeTab(tab({ url: 'chrome://extensions' }))).toBeNull()
		expect(describeTab(tab({ url: 'about:blank' }))).toBeNull()
		expect(describeTab(tab({ url: undefined }))).toBeNull()
		expect(describeTab(tab({ id: undefined }))).toBeNull()
	})

	it('keeps a waiting tab, which is the one value that says a read would reload it', () => {
		expect(describeTab(tab({ status: 'unloaded' }))?.status).toBe('unloaded')
		// A shim, and a Chrome that did not say, are both "the page is there".
		expect(describeTab(tab({ status: undefined }))?.status).toBe('complete')
	})
})

describe('describeOpenTabs', () => {
	it('drops what cannot be read and orders the rest by id', () => {
		const entries = describeOpenTabs([
			tab({ id: 9, url: 'https://example.com/docs' }),
			tab({ id: 3 }),
			tab({ id: 5, url: 'chrome-extension://abc/side-panel.html' }),
			tab({ id: 4, url: 'http://localhost:8080/' }),
		])
		expect(entries.map((entry) => entry.id)).toEqual([3, 4, 9])
	})

	it('is what the file says, so a reader never has to re-derive it', () => {
		const entry = describeTab(tab())
		if (!entry) throw new Error('this tab is readable')
		expect(JSON.parse(renderTab(entry))).toMatchObject({ id: 7, windowId: 1, groupId: null })
		// The record does not repeat the timestamp: it is the file's own mtime.
		expect(renderTab(entry)).not.toContain('lastAccessed')
	})
})
