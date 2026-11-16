import { describe, expect, it } from 'vitest'
import { markdownViewPath, parseMarkdownTabId } from './markdown-view'

describe('markdownViewPath', () => {
	it('names the viewer page and the tab it converts', () => {
		expect(markdownViewPath(42)).toBe('markdown-view.html?tab=42')
	})
})

describe('parseMarkdownTabId', () => {
	it('reads the tab the viewer was opened for', () => {
		expect(parseMarkdownTabId('?tab=42')).toBe(42)
		expect(parseMarkdownTabId('?other=1&tab=7')).toBe(7)
	})

	it('round-trips whatever markdownViewPath wrote', () => {
		const [, search] = markdownViewPath(128).split('?')
		expect(parseMarkdownTabId(`?${search}`)).toBe(128)
	})

	it('reports a missing or malformed tab as absent', () => {
		expect(parseMarkdownTabId('')).toBeUndefined()
		expect(parseMarkdownTabId('?tab=')).toBeUndefined()
		expect(parseMarkdownTabId('?tab=abc')).toBeUndefined()
		// Chrome numbers tabs from 1; a viewer with no tab must not ask about tab -1.
		expect(parseMarkdownTabId('?tab=0')).toBeUndefined()
		expect(parseMarkdownTabId('?tab=-3')).toBeUndefined()
		expect(parseMarkdownTabId('?tab=1.5')).toBeUndefined()
	})
})
