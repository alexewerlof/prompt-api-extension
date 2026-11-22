import { describe, expect, it } from 'vitest'
import { LIVE_DIR } from './locations'
import { isLivePath, liveFileName, livePath, liveTabPath } from './live'

describe('live names', () => {
	it('names a page by its handle, so p1 is /live/p1.md', () => {
		expect(liveFileName('p1')).toBe('p1.md')
		expect(livePath('p1')).toBe(`${LIVE_DIR}/p1.md`)
	})

	it('names the page on screen tab.md, which is not a handle', () => {
		expect(liveTabPath()).toBe(`${LIVE_DIR}/tab.md`)
	})
})

describe('isLivePath', () => {
	it('accepts the two names a note may carry and nothing else', () => {
		expect(isLivePath('/live/p1.md')).toBe(true)
		expect(isLivePath('/live/p12.md')).toBe(true)
		expect(isLivePath('/live/tab.md')).toBe(true)
		// A note is replayed for the rest of the chat, so a path it does not own is a way to
		// read anything on the tree.
		expect(isLivePath('/live/../etc/passwd')).toBe(false)
		expect(isLivePath('/etc/passwd')).toBe(false)
		expect(isLivePath('/live/p.md')).toBe(false)
		expect(isLivePath('/live/notes.md')).toBe(false)
	})
})
