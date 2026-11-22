import assert from 'node:assert/strict'
import { expandSteps, localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '71-run-time-limit'

/**
 * The time bound stops a run that keeps working, and asks before spending more time.
 *
 * The clock starts at the **first token**, not at the request: a server that is loading a model
 * or processing the prompt is not the agent at work. So the first step is fast and the second
 * one is slow, and only the second — measured from the first tool call — can reach the cap.
 *
 * The step cap is set far above the two calls this run makes, so the banner can only be the
 * time one: a scenario that leaves both bounds able to fire cannot tell them apart.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The answer is 42.'],
		// Two tool calls, then a stop at the time bound, then (after Continue) the answer.
		toolScript: (_body, index) => (index < 2 ? 'tool-call' : 'text'),
		toolCall: () => ({ name: 'shell', arguments: JSON.stringify({ command: 'pwd' }) }),
		// Step 0 is instant; step 1 takes longer than the ten-second cap. The clock is already
		// running when step 1 starts, so the bound is reached at its step boundary.
		delayFor: (_body, index) => (index === 1 ? 11_000 : 10),
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				model: 'llama-3.2-3b-instruct',
				context: {
					compactionThreshold: 0.75,
					keepRecentTurns: 4,
					outputReserveRatio: 0.2,
					maxToolSteps: 20,
					stepLimitEnabled: true,
					timeLimitEnabled: true,
					maxRunSeconds: 10,
				},
				tools: { enabled: ['shell'], autoApprove: ['shell'] },
			}),
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('Where am I?')
		await page.locator('button[aria-label="Submit"]').click()

		// The time bound is reached at the second step boundary, and the run stops without an answer.
		await page.waitForSelector('.notice--warn', { timeout: 30_000 })
		const banner = await page.locator('.notice--warn').textContent()
		assert.match(banner, /time limit of 10 s/)
		// The number in the sentence is the setting that was reached.
		assert.equal(await page.locator('.notice__link').textContent(), '10 s')
		assert.equal(server.requests.length, 2, 'the clock stops the loop after two steps')
		assert.equal(await page.locator('.tool').count(), 2)
		// The cap is a question, not an ending: the steps stay visible with what they did.
		assert.equal(await page.locator('.steps__summary').getAttribute('aria-expanded'), 'true')

		// The number opens the section that owns both bounds.
		await page.locator('.notice__link').click()
		await page.waitForFunction(() => window.__LB_AI_TEST__.opened.some((url) => url.includes('settings.html')))

		// Continue is a new run over the same answer: the clock starts again at the next token.
		await page.locator('.notice--warn button', { hasText: 'Continue' }).click()
		await page.waitForFunction(() => document.body.innerText.includes('The answer is 42.'))

		assert.equal(await page.locator('.notice--warn').count(), 0)
		assert.equal(await page.locator('.message--assistant').count(), 1)
		assert.equal(server.requests.length, 3)
		const resumed = server.requests.at(-1)
		assert.deepEqual(
			resumed.messages.map((message) => message.role),
			['system', 'user', 'assistant', 'tool', 'tool'],
		)
		const withCalls = resumed.messages.filter(
			(message) => message.role === 'assistant' && Array.isArray(message.tool_calls),
		)
		assert.equal(withCalls.length, 1)
		assert.equal(withCalls[0].tool_calls.length, 2, 'both earlier calls are replayed')
		await expandSteps(page)
		assert.equal(await page.locator('.tool').count(), 2)
	} finally {
		await server.close()
	}
}
