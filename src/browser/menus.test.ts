import { describe, expect, it } from 'vitest'
import { CONTEXT_MENU_ITEMS, MENU_ADD, MENU_MARKDOWN, MENU_ROOT } from './menus'

const byId = (id: string) => CONTEXT_MENU_ITEMS.find((item) => item.id === id)
const children = CONTEXT_MENU_ITEMS.filter((item) => item.parentId === MENU_ROOT)

describe('context menu', () => {
	it('is one parent with the two things the extension does with a page', () => {
		// Chrome collapses any second visible item into a parent submenu of its own making,
		// so the parent is declared here: its title and order are the extension's.
		expect(byId(MENU_ROOT)?.title).toBe('Local Browser AI')
		expect(byId(MENU_ROOT)?.parentId).toBeUndefined()
		expect(children.map((item) => item.id)).toEqual([MENU_ADD, MENU_MARKDOWN])
	})

	it('names the two actions in the words the UI uses', () => {
		expect(byId(MENU_ADD)?.title).toBe('Add to chat')
		expect(byId(MENU_MARKDOWN)?.title).toBe('Convert to Markdown')
	})

	it('shows both children with a selection, so the submenu never loses a row', () => {
		for (const item of CONTEXT_MENU_ITEMS) {
			expect(item.contexts).toEqual(['page', 'selection'])
		}
	})

	it('uses unique ids', () => {
		const ids = CONTEXT_MENU_ITEMS.map((item) => item.id)
		expect(new Set(ids).size).toBe(ids.length)
	})

	it('declares the parent before a child that points at it', () => {
		// `create` resolves `parentId` against the items already created.
		const parentIndex = CONTEXT_MENU_ITEMS.findIndex((item) => item.id === MENU_ROOT)
		for (const item of children) {
			expect(CONTEXT_MENU_ITEMS.indexOf(item)).toBeGreaterThan(parentIndex)
		}
	})
})
