import { describe, expect, it } from 'vitest'
import { createSessionHandlers, type SessionArea } from './session-rpc'

/**
 * The worker's half of the session area, with a fake area — the same behaviour
 * `ChromeStore('session')` has, because the two must be interchangeable: a scratch file written
 * by the panel and one written by the harness land in the same keys.
 */

function fakeArea(seed: Record<string, unknown> = {}): SessionArea & { values: Map<string, unknown> } {
	const values = new Map(Object.entries(seed))
	return {
		values,
		async get(key?: string) {
			if (key === undefined) return Object.fromEntries(values)
			return values.has(key) ? { [key]: values.get(key) } : {}
		},
		async set(items) {
			for (const [name, value] of Object.entries(items)) values.set(name, value)
		},
		async remove(key) {
			values.delete(key)
		},
	}
}

describe('the session RPC', () => {
	it('answers the fallback for a key the area does not hold', async () => {
		const handlers = createSessionHandlers(fakeArea())
		expect(await handlers.get('missing', [])).toEqual({ value: [] })
	})

	it('answers the stored value rather than the fallback', async () => {
		const handlers = createSessionHandlers(fakeArea({ 'scratch.1': { text: 'hi' } }))
		expect(await handlers.get('scratch.1', null)).toEqual({ value: { text: 'hi' } })
	})

	it('distinguishes a stored `undefined` from a missing key', async () => {
		// `key in stored` is what makes this true; truthiness would answer the fallback and the
		// caller would silently see its own default instead of what was written.
		const handlers = createSessionHandlers(fakeArea({ key: undefined }))
		expect(await handlers.get('key', 'fallback')).toEqual({ value: undefined })
	})

	it('writes and removes one key without touching its neighbours', async () => {
		const area = fakeArea({ keep: 1 })
		const handlers = createSessionHandlers(area)
		await handlers.set('gone', 2)
		expect(area.values.get('gone')).toBe(2)
		await handlers.remove('gone')
		expect(area.values.has('gone')).toBe(false)
		expect(area.values.get('keep')).toBe(1)
	})

	it('lists only the keys under a prefix', async () => {
		// The scratch backend lists `fs/inode/` and `fs/dent/` apart from the page handoff and the
		// omnibox prompt, so a prefix that leaked would put another surface's row in the tree.
		const handlers = createSessionHandlers(fakeArea({ 'fs/inode/a': 1, 'fs/dent/b': 2, pending: 3 }))
		const { entries } = await handlers.entries('fs/inode/')
		expect(entries).toEqual([['fs/inode/a', 1]])
	})
})
