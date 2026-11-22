import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '75-one-chat-one-window'

/**
 * Wait for a sentence on screen.
 *
 * Polled by timer, not by animation frame: the default `raf` polling stops in a background page,
 * and a page in a background **window** is exactly what this scenario is about — the first
 * assertion below would otherwise time out only when the suite runs in parallel.
 */
function waitForText(page, text) {
	return page.waitForFunction((expected) => document.body.innerText.includes(expected), text, {
		polling: 100,
		timeout: 15000,
	})
}

/**
 * A chat belongs to one window at a time.
 *
 * Two panels on one chat is not two views of a conversation: each holds its own conversation in
 * memory and appends its own lines to one log, so the transcript becomes two conversations
 * interleaved and the history still shows one. That is what the user saw before this existed.
 *
 * Four facts are checked here, and the first is the one they reported: a second window does not
 * open on the same chat by default, an explicit attempt is refused with the lock, Take over moves
 * the chat and stops the window that lost it, and taking it back does the same in reverse.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({ chunks: ['Answer from the first window.'] })
	const title = `Claimed ${Date.now()}`
	try {
		const config = { settings: localSettings(server.endpoint) }
		await ctx.open(config)
		const first = ctx.page

		await first.locator('.composer__input').fill(title)
		await first.locator('button[aria-label="Submit"]').click()
		await waitForText(first, 'Answer from the first window.')

		// A second window, in the same browser: same profile, so the same database.
		const second = await ctx.openExtra({ ...config, windowId: 2 }, '/side-panel.html')
		await second.waitForSelector('.app', { timeout: 15000 })

		// It does **not** reopen the chat the other window is showing. Which chat a window had is
		// remembered per window, and a chat another window holds is not restored quietly: opening
		// a panel must never put a question on screen.
		assert.equal(await second.locator('.message').count(), 0)
		assert.equal(await second.locator('.header__title').textContent(), 'New chat')

		// Asking for it explicitly is refused, and the refusal names the fact rather than a number.
		await second.locator('button[aria-label="Chat history"]').click()
		await second.locator('.history__main').first().click()
		// The empty chat renders an `.empty__title` of its own, so waiting for the element would pass
		// on the state this assertion is meant to replace — wait for the sentence instead.
		await waitForText(second, 'Open in another window')
		assert.match(await second.locator('.empty__subtitle').textContent(), /open in another window/)
		// A locked panel cannot write: no composer, so no second writer.
		assert.equal(await second.locator('.composer__input').count(), 0)

		// Take over is the escape hatch, and it works: the chat arrives with its transcript.
		await second.locator('.empty__actions button', { hasText: 'Take over here' }).click()
		await second.waitForSelector('.composer__input')
		await waitForText(second, title)
		assert.equal(await second.locator('.message--assistant').count(), 1)

		// The window that lost the chat stops writing and says so, rather than racing the winner.
		await waitForText(first, 'Open in another window')
		assert.match(await first.locator('.empty__subtitle').textContent(), /moved there/)
		assert.equal(await first.locator('.composer__input').count(), 0)
		// It did not keep a run going against a chat it no longer holds.
		assert.equal(await first.locator('button[aria-label="Stop generating"]').count(), 0)

		// And the reverse works, so the chat is never stranded in a window the user cannot reach.
		await first.bringToFront()
		await first.locator('.empty__actions button', { hasText: 'Take over here' }).click()
		await first.waitForSelector('.composer__input')
		await waitForText(second, 'Open in another window')

		// Only one writer ever reached the provider for this chat.
		assert.equal(server.requests.length, 1)
	} finally {
		await server.close()
	}
}
