import { afterEach, describe, expect, it, vi } from 'vitest'
import { getTabInfo, takePendingOmniboxPrompt, takePendingPages } from './client'

/**
 * The two boot-time drains answer "nothing" where nothing is the truth.
 *
 * `bootstrap()` awaits both before the panel can paint, so a rejection there costs the panel the
 * chat it was about to restore. A plain web page has nothing queued *and* no way to queue
 * anything — no context menu, no toolbar button, no address-bar keyword — which is why the
 * answer is empty rather than an error. Every other request still throws, because an action that
 * needs a worker has nothing sensible to do without one.
 */

type ChromeStub = {
	runtime: {
		id: string
		sendMessage: (message: unknown) => Promise<unknown>
	}
}

function stubChrome(sendMessage: (message: unknown) => Promise<unknown>): ChromeStub {
	const stub: ChromeStub = { runtime: { id: 'test-id', sendMessage } }
	;(globalThis as { chrome?: unknown }).chrome = stub
	return stub
}

afterEach(() => {
	delete (globalThis as { chrome?: unknown }).chrome
})

describe('the boot drains without a worker', () => {
	it('reports no pending pages and never sends a request', async () => {
		// No `chrome` at all: a plain page, which is exactly what `npm run serve` produces.
		await expect(takePendingPages(1, 0)).resolves.toEqual([])
	})

	it('reports no omnibox prompt', async () => {
		await expect(takePendingOmniboxPrompt(1, 0)).resolves.toBeNull()
	})
})

describe('the boot drains with a worker', () => {
	it('asks the worker for the queued tabs', async () => {
		const sendMessage = vi.fn(() =>
			Promise.resolve({
				ok: true,
				value: {
					pages: [
						{ tabId: 4, via: 'menu' },
						{ tabId: 9, via: 'toolbar' },
					],
				},
			}),
		)
		stubChrome(sendMessage)

		await expect(takePendingPages(1, 0)).resolves.toEqual([
			{ tabId: 4, via: 'menu' },
			{ tabId: 9, via: 'toolbar' },
		])
		expect(sendMessage).toHaveBeenCalledTimes(1)
	})

	it('takes the omnibox prompt the worker still holds', async () => {
		const prompt = { text: 'summarise this', tabId: 3 }
		const sendMessage = vi.fn(() => Promise.resolve({ ok: true, value: { prompt } }))
		stubChrome(sendMessage)

		await expect(takePendingOmniboxPrompt(1, 0)).resolves.toEqual(prompt)
	})
})

describe('a request that needs the worker', () => {
	it('still throws when there is no worker, so the caller can report it', async () => {
		// A page capture cannot be answered by "no tabs queued": the caller has to show why.
		await expect(getTabInfo(1)).rejects.toMatchObject({ kind: 'unsupported' })
	})

	it('still surfaces a refusal from the worker', async () => {
		stubChrome(() => Promise.resolve({ ok: false, error: { kind: 'permission', message: 'Denied.' } }))

		await expect(getTabInfo(1)).rejects.toMatchObject({ kind: 'permission', message: 'Denied.' })
	})
})
