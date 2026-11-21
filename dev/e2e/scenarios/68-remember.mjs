import assert from 'node:assert/strict'
import { expandSteps, localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '68-remember'

/**
 * The model's only write, end to end.
 *
 * `remember` takes text and nothing else, so the schema the request carries has one property and
 * there is no id or path for a page to talk the model into. The call needs no approval — it can
 * only fill a free slot in `~/memory` — and what comes back is the path and the size, because the
 * note itself is now a file. The last promise is the one only an end-to-end test can make: the
 * note really is in the tree, at the name the tool reported.
 */
export async function run(ctx) {
	const text = 'The user prefers tabs to spaces.'
	const server = await startFakeModelServer({
		chunks: ['Noted.'],
		toolScript: (body, index) =>
			index > 0 || body.messages.some((message) => message.role === 'tool') ? 'text' : 'tool-call',
		toolCall: { name: 'remember', arguments: JSON.stringify({ text }) },
	})

	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				// Only the note writer, so the one tool in the request is the one under test.
				tools: { enabled: ['remember'], autoApprove: [], mcp: [] },
			}),
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('Remember that I prefer tabs.')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('Noted.'))
		await expandSteps(page)
		assert.equal(await page.locator('.tool__name').textContent(), 'Saving to memory')

		// One argument and no path: the file is named by the handler, not by the model.
		const definition = server.requests[0].tools.find((entry) => entry.function?.name === 'remember')
		assert.ok(definition, 'remember should be offered')
		assert.deepEqual(Object.keys(definition.function.parameters.properties), ['text'])

		// No approval was in the way: the result is already in the next request.
		assert.equal(server.requests.length, 2)
		const toolMessage = server.requests[1].messages.find((message) => message.role === 'tool')
		assert.ok(toolMessage, 'the result should be sent back to the model')
		const content =
			typeof toolMessage.content === 'string' ? toolMessage.content : JSON.stringify(toolMessage.content)
		const result = JSON.parse(content)
		assert.equal(result.ok, true)
		assert.equal(result.path, '/home/user/memory/1.md')
		assert.equal(result.size, text.length)
		// The note is a file now, so the result does not repeat it.
		assert.equal(result.text, undefined)

		// The write is real, and it is at the path the model was told about.
		const explorer = await ctx.openExtra({}, '/files.html#/home/user/memory')
		await explorer.waitForSelector('.files__panes .files__pane--tree')
		const listing = explorer.locator('.files__pane--listing')
		await listing.locator('.listing__name', { hasText: '1.md' }).waitFor({ timeout: 15000 })
		// Written by `lm`, in a directory the model may write: the owner column is provenance.
		assert.match(await listing.locator('tbody tr').first().textContent(), /-rw-r-----\s*lm:agents/)
		await listing.locator('.listing__name', { hasText: '1.md' }).click()
		await explorer.waitForSelector('.files__pane--contents pre', { timeout: 15000 })
		assert.equal((await explorer.locator('.files__pane--contents pre').textContent()).trim(), text)
	} finally {
		await server.close()
	}
}
