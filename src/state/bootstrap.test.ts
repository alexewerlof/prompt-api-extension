// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The panel has to open with or without the extension.
 *
 * Two promises are tested here, and both were broken at once. A boot rejection used to leave
 * `bootStatusStore` on `loading` forever, so the panel showed three dots and the reason went to
 * the console; and the first thing that could reject was a request to a service worker that a
 * plain web page does not have, which made `npm run serve` a page that never opened. jsdom has no
 * `chrome` at all, which is exactly the state worth proving.
 */

const state = vi.hoisted(() => ({
	/** The first step of the boot is also the simplest thing that can go wrong. */
	failAtSettings: false,
	message: 'The stored settings could not be read.',
}))

vi.mock('./settings', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./settings')>()
	return {
		...actual,
		initSettings: async () => {
			if (state.failAtSettings) throw new Error(state.message)
			await actual.initSettings()
		},
	}
})

import { bootStatusStore, bootstrap } from './bootstrap'

beforeEach(() => {
	delete (globalThis as { chrome?: unknown }).chrome
})

describe('bootstrap without a service worker', () => {
	it('reports a failed boot instead of leaving the panel on the spinner', async () => {
		state.failAtSettings = true

		// Resolves, not rejects: `src/app/main.tsx` `void`s this call, so a rejection here would be
		// an unhandled one and nothing could render the reason.
		await expect(bootstrap()).resolves.toBeUndefined()
		expect(bootStatusStore.get()).toEqual({ state: 'failed', message: state.message })
	})

	it('reaches ready on a plain page, where nothing can be queued', async () => {
		state.failAtSettings = false

		await bootstrap()

		// Both boot-time drains run against a missing worker: no pending tabs, no omnibox prompt,
		// and neither may stop the chat from opening.
		expect(bootStatusStore.get()).toEqual({ state: 'ready' })
	})
})
