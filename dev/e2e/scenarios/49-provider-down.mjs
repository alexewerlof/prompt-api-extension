import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '49-provider-down'

/** A port nothing listens on: bound once to learn the number, then released. */
async function closedEndpoint() {
	const server = createServer()
	const port = await new Promise((resolve, reject) => {
		server.once('error', reject)
		server.listen(0, '127.0.0.1', () => resolve(server.address().port))
	})
	await new Promise((resolve) => server.close(resolve))
	return { port, endpoint: `http://127.0.0.1:${port}/v1` }
}

/**
 * A server that is not running is a normal state, not a broken extension.
 *
 * A local provider is started and stopped by hand — it is not running when the machine boots, it
 * is restarted after an update, and a model takes a minute to load — so "unreachable" is a state
 * of the world rather than a fault (`slm-harness`). Two things follow, and this scenario is both:
 *
 * - the failure is **one error part in the transcript**, naming the endpoint and saying it may be
 *   temporary, with Retry — and the composer takes the next prompt;
 * - nothing reaches the console at `warn` or above, because `chrome://extensions` → Errors lists
 *   warnings **as well as** errors, so a `console.warn` here is a screenshot of "the extension is
 *   broken" in a build that is behaving exactly as designed.
 */
export async function run(ctx) {
	// The browser logs the refused connection itself; that line is not ours to remove.
	ctx.expectConsoleError(/Failed to load resource/)
	const offline = await closedEndpoint()
	await ctx.open({ settings: localSettings(offline.endpoint) })
	const { page } = ctx

	// A promise the panel leaves unhandled is an "Uncaught (in promise)" entry there too.
	await page.evaluate(() => {
		const rejections = []
		window.__rejections = rejections
		window.addEventListener('unhandledrejection', (event) => rejections.push(String(event.reason)))
	})

	await page.locator('.composer__input').fill('Are you there?')
	await page.locator('button[aria-label="Submit"]').click()

	const card = page.locator('.message__error')
	await card.waitFor()
	assert.match(await card.textContent(), /Could not reach the provider/i)
	assert.match(await card.textContent(), /This may be temporary\./)

	// The run ends, so the composer takes the next prompt and no Stop button is left behind.
	await page.locator('.composer__input').fill('Again?')
	await page.waitForSelector('button[aria-label="Submit"]')
	assert.equal(await page.locator('button[aria-label="Stop generating"]').count(), 0)
	assert.deepEqual(await page.evaluate(() => window.__rejections), [])

	// The failure is in the transcript once, and the retry offer is the footer's.
	assert.equal(await page.locator('.message__error').count(), 1)
	assert.equal(await page.locator('.notice--bad').count(), 0)

	// The SDK's own `console.error` is off, and nothing of ours is logged as a defect either.
	assert.deepEqual(
		ctx.consoleErrors.filter((text) => /Failed to fetch|provider call failed/.test(text)),
		[],
		'one friendly error part is the whole report',
	)
	// `chrome://extensions` → Errors collects warnings too, so an expected failure must not warn.
	assert.deepEqual(
		ctx.consoleWarnings.filter((text) => /provider|Failed to fetch/.test(text)),
		[],
		'a provider that is down must not look like an extension defect',
	)

	// And it is recoverable in the same chat once the server is started — at the address the chat
	// already holds, because that is what actually happens: the user starts llama.cpp, nothing in
	// the app changes. No reload, no re-adding the provider, no exception left behind.
	const server = await startFakeModelServer({ chunks: ['Back again.'], port: offline.port })
	try {
		await page.locator('.composer__input').fill('Are you there now?')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('Back again.'))
		assert.deepEqual(await page.evaluate(() => window.__rejections), [])
		// The failure stayed in the transcript as a past turn; the chat is one conversation.
		assert.equal(await page.locator('.message__error').count(), 1)
	} finally {
		await server.close()
	}
}
