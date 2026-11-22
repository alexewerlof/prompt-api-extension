import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '76-run-interrupted'

/**
 * A run whose host died is a question, not a lost answer.
 *
 * The panel is the host today, so closing or reloading it mid-answer destroys the loop. What
 * survives is the `runs` row — and the row is the *question*, not a memory of a status: a
 * `running` row read by a document that did not write it means the answer was interrupted, so
 * the panel offers Continue, and Continue re-runs the same turn over the transcript rather than
 * starting a second bubble.
 *
 * Three promises, and each was a bug when it was wrong:
 *
 * - the fold reports the answer as `interrupted`, not as `aborted` (the user never pressed
 *   Stop, so Continue is legitimate) and not as still streaming (no typing indicator for ever);
 * - the offer names the answer and survives until the user answers it;
 * - continuing adds to the same message, and the answered chat leaves no offer behind.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The first half.', ' And the rest.'],
		// The first request is slow enough to reload in the middle of it; the continuation is not.
		delayFor: (_body, index) => (index === 0 ? 400 : 10),
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, { model: 'llama-3.2-3b-instruct' }),
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('Tell me something.')
		await page.locator('button[aria-label="Submit"]').click()

		// Half the answer is on screen when the panel is destroyed, which is the moment the
		// in-memory run and its promise die with the document.
		await page.waitForFunction(() => document.body.innerText.includes('The first half.'))
		await page.reload()
		await page.waitForSelector('.composer__input')

		// The answer stopped with its host, and the panel says so with the way back. The bubble is
		// not left "typing": the fold finished the sentence, which is what makes Continue honest.
		await page.waitForSelector('.notice--warn')
		assert.match(await page.locator('.notice--warn').textContent(), /interrupted/)
		assert.equal(await page.locator('.typing').count(), 0)
		assert.equal(await page.locator('.message--assistant').count(), 1)

		// Continue re-runs the same turn: one bubble, the whole answer, and no offer left.
		await page.locator('.notice--warn button', { hasText: 'Continue' }).click()
		await page.waitForFunction(() => document.body.innerText.includes('And the rest.'))
		assert.equal(await page.locator('.notice--warn').count(), 0)
		assert.equal(await page.locator('.message--assistant').count(), 1)

		// The row was the question, so answering it spent it: reopening the chat shows no banner.
		await page.reload()
		await page.waitForSelector('.composer__input')
		assert.equal(await page.locator('.notice--warn').count(), 0)
	} finally {
		await server.close()
	}
}
