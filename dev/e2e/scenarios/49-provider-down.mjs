import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { localSettings } from '../fixtures.mjs'

export const name = '49-provider-down'

/** A port nothing listens on: bound once to learn the number, then released. */
async function closedEndpoint() {
	const server = createServer()
	const port = await new Promise((resolve, reject) => {
		server.once('error', reject)
		server.listen(0, '127.0.0.1', () => resolve(server.address().port))
	})
	await new Promise((resolve) => server.close(resolve))
	return `http://127.0.0.1:${port}/v1`
}

/**
 * A server that is not running is a normal state, not a broken extension.
 *
 * The failure is one error part in the transcript; it must not reach the console as an
 * error, because `chrome://extensions` → Errors lists a panel's console errors as failures
 * of the extension, and because a user who pressed Stop asks for no report at all.
 */
export async function run(ctx) {
	// The browser logs the refused connection itself; that line is not ours to remove.
	ctx.expectConsoleError(/Failed to load resource/)
	await ctx.open({ settings: localSettings(await closedEndpoint()) })
	const { page } = ctx

	// The report belongs in the transcript, not in the console: Chrome's extension error
	// page lists the panel's console errors as defects, so a handled failure is a warning.
	const warnings = []
	page.on('console', (message) => {
		if (message.type() === 'warning') warnings.push(message.text())
	})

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
	assert.equal(await page.locator('.banner--error').count(), 0)

	// Nothing reached the console as an error: the SDK's own `console.error` is off.
	assert.equal(
		ctx.consoleErrors.filter((text) => /Failed to fetch|provider call failed/.test(text)).length,
		0,
		'one friendly error part is the whole report',
	)
	// ...and the failure is still traceable, once, at a level Chrome does not flag.
	assert.match(warnings.join('\n'), /provider call failed: network/)
}
