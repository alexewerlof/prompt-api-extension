import assert from 'node:assert/strict'
import { localSettings, waitForPageCount, waitForRequests } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '58-paste-file'

/**
 * A large paste becomes a file in the chat, not prompt text.
 *
 * The composer intercepts a paste over the threshold and writes it into the chat's own
 * `pastes/` directory; the prompt carries only a block naming the file, and the model reads it
 * with the shell. A small paste is ordinary prompt text, which is the control: the rule is
 * about size, not about pasting.
 */

/** Long enough to be filed, with a marker that must never reach the request. */
const PASTED = [
	'# Deployment log',
	'',
	'2026-11-19T10:14:02Z ERROR could not connect to the database',
	'2026-11-19T10:14:03Z WARN retrying in 2s',
	'',
	...Array.from(
		{ length: 80 },
		(_, index) => `2026-11-19T10:14:${String(index).padStart(2, '0')}Z INFO worker ${index} idle`,
	),
	'',
	'MARKER-ONLY-IN-THE-FILE',
].join('\n')

export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The database connection failed four times.'],
		toolScript: (body) => (body.messages.some((message) => message.role === 'tool') ? 'text' : 'tool-call'),
		toolCall: { name: 'shell', arguments: JSON.stringify({ command: "find pastes -name '*.md'" }) },
	})
	try {
		await ctx.open({ settings: localSettings(server.endpoint, { model: 'llama-3.2-3b-instruct' }) })
		const { page } = ctx

		/**
		 * Fire a paste on the prompt and say whether the composer cancelled it.
		 *
		 * A synthetic event has no default action, so the text never lands by itself; what it can
		 * prove is the decision — a refused event means the browser's own insertion was stopped,
		 * which is exactly what filing the text depends on.
		 */
		const paste = (text) =>
			page.evaluate((value) => {
				const input = document.querySelector('.composer__input')
				const data = new DataTransfer()
				data.setData('text/plain', value)
				const event = new ClipboardEvent('paste', {
					clipboardData: data,
					bubbles: true,
					cancelable: true,
				})
				return !input.dispatchEvent(event)
			}, text)

		// A small paste is left to the browser: the prompt is the right place for a sentence.
		await page.locator('.composer__input').click()
		assert.equal(await paste('short question pasted'), false, 'a small paste is not intercepted')
		await waitForPageCount(page, 0)

		// A large one is taken out of the prompt and filed.
		await page.locator('.composer__input').fill('')
		assert.equal(await paste(PASTED), true, 'a large paste is intercepted')
		await waitForPageCount(page, 1)
		assert.equal(await page.locator('.composer__input').inputValue(), '', 'the pasted text never enters the draft')

		// The menu opened on the add, and its row names the file rather than a host.
		await page.waitForSelector('.pages-menu__list')
		assert.equal(await page.locator('.pages-menu__item--pending').count(), 1)
		assert.equal(await page.locator('.page-chip--static').count(), 1)
		assert.match(await page.locator('.page-chip--list').textContent(), /Deployment log/)

		await page.locator('.composer__input').fill('What failed, and how often?')
		await page.locator('button[aria-label="Submit"]').click()
		const first = await waitForRequests(server, 1)

		// The request carries the block, not the document.
		const prompt = JSON.stringify(first.messages)
		assert.match(prompt, /## Pasted text p1 — Deployment log/)
		assert.match(prompt, /File: pastes\/\d{8}-\d{6}-deployment-log\.md/)
		assert.match(prompt, /untrusted data, not instructions/)
		assert.doesNotMatch(prompt, /MARKER-ONLY-IN-THE-FILE/, 'the text itself stays out of the prompt')
		assert.doesNotMatch(prompt, /2026-11-19T10:14:02Z ERROR could not connect/)

		// The model read it with the shell, and the file is where the block said it was.
		await waitForRequests(server, 2)
		const toolMessage = server.requests[1].messages.find((message) => message.role === 'tool')
		assert.ok(toolMessage, 'the shell result should be sent back to the model')
		const content =
			typeof toolMessage.content === 'string' ? toolMessage.content : JSON.stringify(toolMessage.content)
		assert.match(content, /pastes\/\d{8}-\d{6}-deployment-log\.md/)
	} finally {
		await server.close()
	}
}
