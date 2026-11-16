/**
 * The page context menu.
 *
 * Chrome collapses more than one visible item from one extension into a parent submenu,
 * and there is no `contextMenus.onShown` to retitle an item as the menu opens (that event
 * is Firefox's). So the parent is created explicitly rather than left to Chrome: its title
 * is the extension's name, its order is ours, and both children can share the same
 * contexts without the shape of the menu changing under the pointer.
 *
 * The descriptor list is data, so the menu can be asserted in a unit test without a
 * browser: `createMenus` in the worker only replays it.
 */

export const MENU_ROOT = 'lbai'
/** Add the page on screen to the chat; a selection also quotes the passage. */
export const MENU_ADD = 'lbai-add'
/** Convert the page on screen to markdown and open it in a new tab. */
export const MENU_MARKDOWN = 'lbai-markdown'

export interface ContextMenuItem {
	id: string
	title: string
	/** The parent's id, or absent for the parent itself. */
	parentId?: string
	contexts: [chrome.contextMenus.ContextType, ...chrome.contextMenus.ContextType[]]
}

/**
 * Both children appear in both contexts. The markdown item always converts the whole
 * page — a selection is a fact about *where* the click happened, not a request to convert
 * part of it — but keeping the two items together is what keeps the submenu two rows deep
 * whatever is selected.
 */
const PAGE_CONTEXTS: [chrome.contextMenus.ContextType, ...chrome.contextMenus.ContextType[]] = ['page', 'selection']

export const CONTEXT_MENU_ITEMS: readonly ContextMenuItem[] = [
	{ id: MENU_ROOT, title: 'Local Browser AI', contexts: PAGE_CONTEXTS },
	{ id: MENU_ADD, parentId: MENU_ROOT, title: 'Add to chat', contexts: PAGE_CONTEXTS },
	{ id: MENU_MARKDOWN, parentId: MENU_ROOT, title: 'Convert to Markdown', contexts: PAGE_CONTEXTS },
]
