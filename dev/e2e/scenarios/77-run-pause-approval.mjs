import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '77-run-pause-approval'

/**
 * A question the run was holding when its host died is still a question.
 *
 * An approval is the one pause the loop writes itself, because asking is all a tool approval
 * does: the row says `paused{approval}` for exactly as long as the dialog is on screen. A reload
 * destroys the promise the dialog would have resolved, so the question can no longer be answered
 * — but naming it is what makes the offer make sense, and Continue re-runs the step the tool
 * never got to (the unanswered call is dropped from the request, `toModelMessages`).
 *
 * The row is not a status: `paused` without a pause would be a question nobody can name, which
 * is why `RunMark` is a union (`src/harness/ports.ts`).
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The guide says nothing unusual.'],
		// The first request asks for the tool; the continuation (after Continue) answers.
		toolScript: (_body, index) => (index === 0 ? 'tool-call' : 'text'),
		toolCall: () => ({
			name: 'read_page',
			arguments: JSON.stringify({ url: 'https://example.com/guide' }),
		}),
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				model: 'llama-3.2-3b-instruct',
				tools: { enabled: ['read_page'], autoApprove: [], mcp: [] },
			}),
			hostAccess: 'ask',
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('Read the guide and summarise it.')
		await page.locator('button[aria-label="Submit"]').click()

		// The run is waiting on a person, and that is what the row records.
		await page.waitForSelector('.tool__approval')
		await page.reload()
		await page.waitForSelector('.composer__input')

		// The dialog is gone with the promise that would have answered it, so the panel offers the
		// answer instead — and names the tool, which is the whole point of persisting the pause.
		await page.waitForSelector('.notice--warn')
		const sentence = await page.locator('.notice--warn').textContent()
		assert.match(sentence, /stopped while it was waiting/)
		assert.match(sentence, /approval to run/)
		assert.match(sentence, /read_page/)
		assert.equal(await page.locator('.tool__approval').count(), 0)

		// Continue re-runs the step the tool never got to, and the answer arrives in one bubble.
		await page.locator('.notice--warn button', { hasText: 'Continue' }).click()
		await page.waitForFunction(() => document.body.innerText.includes('nothing unusual'))
		assert.equal(await page.locator('.notice--warn').count(), 0)
		assert.equal(await page.locator('.message--assistant').count(), 1)

		// The unanswered call is not replayed as a finished one: the second request carries the
		// user turn alone, which is why the model answers instead of waiting for a result it
		// never got.
		const resumed = server.requests.at(-1)
		const toolCalls = resumed.messages.flatMap((message) => message.tool_calls ?? [])
		assert.equal(toolCalls.length, 0)
	} finally {
		await server.close()
	}
}
