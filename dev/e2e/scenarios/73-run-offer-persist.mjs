import assert from 'node:assert/strict'
import { localSettings, pagePath, waitForPageCount } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '73-run-offer-persist'

/**
 * A question the user has not answered outlives the panel.
 *
 * Hitting a bound stops the run with an offer, and that offer used to live only in the panel's
 * memory: closing or reloading the panel lost it, and the only way back was to regenerate the
 * whole answer. It is a row now, tied to the chat, so reopening the chat brings the question
 * back with the same numbers — and Continue still spends another budget over the same answer.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The page states it in the first paragraph.'],
		// Two tool calls, then (on the continuation) the answer.
		toolScript: (_body, index) => (index < 2 ? 'tool-call' : 'text'),
		toolCall: (body) => ({ name: 'shell', arguments: JSON.stringify({ command: `toc ${pagePath(body)}` }) }),
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				model: 'llama-3.2-3b-instruct',
				context: {
					compactionThreshold: 0.75,
					keepRecentTurns: 4,
					outputReserveRatio: 0.2,
					maxToolSteps: 2,
				},
				tools: { enabled: ['shell'], autoApprove: ['shell'] },
			}),
			tab: { id: 42, url: 'https://example.com/pricing', title: 'Example Pricing' },
		})
		const { page } = ctx

		await waitForPageCount(page, 1)
		await page.locator('.composer__input').fill('What does the page say?')
		await page.locator('button[aria-label="Submit"]').click()

		// The cap is reached and the run stops with a question.
		await page.waitForSelector('.notice--warn')
		const before = await page.locator('.notice--warn').textContent()
		assert.match(before, /limit of 2 tool steps/)

		// Reload: the panel is destroyed and rebuilt from the database, and the question is the
		// chat's, so it comes back — same bound, same number, no second attempt needed.
		await page.reload()
		await page.waitForSelector('.composer__input')
		await page.waitForSelector('.notice--warn')
		assert.match(await page.locator('.notice--warn').textContent(), /limit of 2 tool steps/)

		// Continue still continues the same answer: it spends another budget over the tool calls
		// the transcript already carries rather than starting a second bubble.
		await page.locator('.notice--warn button', { hasText: 'Continue' }).click()
		await page.waitForFunction(() => document.body.innerText.includes('The page states it in the first paragraph.'))

		assert.equal(await page.locator('.notice--warn').count(), 0)
		assert.equal(await page.locator('.message--assistant').count(), 1)

		// The interruption in the middle did not duplicate the work: the continuation replayed
		// both tool calls instead of asking the model to make them again.
		const resumed = server.requests.at(-1)
		const withCalls = resumed.messages.filter(
			(message) => message.role === 'assistant' && Array.isArray(message.tool_calls),
		)
		assert.equal(withCalls.length, 1)
		assert.equal(withCalls[0].tool_calls.length, 2)

		// And the answered chat leaves no offer behind: reopening it shows no banner.
		await page.reload()
		await page.waitForSelector('.composer__input')
		assert.equal(await page.locator('.notice--warn').count(), 0)
	} finally {
		await server.close()
	}
}
