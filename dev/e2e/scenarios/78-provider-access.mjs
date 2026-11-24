import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '78-provider-access'

/** A host that is not loopback, so the grant pattern is readable in the recorder. */
const ENDPOINT = 'http://llm.example.com:8080/v1'

/**
 * The Base URL's grant control is one button, and one press is the whole exchange.
 *
 * `chrome.permissions.request()` already answers the question: it resolves `true` without a
 * prompt for an origin that is granted and raises Chrome's own dialog for one that is not. So
 * the button asks rather than checks, and a refusal leaves a sentence with no second control —
 * the button above it is the retry. Three promises, one per part:
 *
 * 1. a granted host opens on its tick, without a click and without a prompt;
 * 2. a refused prompt says which host and offers nothing else, and the click is what asked;
 * 3. allowing the same prompt brings the tick back, while a *different* host loses it.
 *
 * Headless Chromium cannot paint a permission dialog, so `permissionRequests` — every
 * `permissions.request()` the page made — is the evidence that the press asked.
 */
export async function run(ctx) {
	const settings = localSettings(ENDPOINT)
	await ctx.openSettings({ settings }, '#providers')
	const page = ctx.page

	await page.locator('.provider:has-text("Fake local server") button:has-text("Edit")').click()
	const editor = page.locator('section.group:has-text("Edit Fake local server")')
	await editor.waitFor()

	const check = editor.locator('.url-row button')
	assert.equal(await check.textContent(), 'Check access', 'one word for the action, not two')
	assert.equal(await editor.locator('button:has-text("Check site access")').count(), 0, 'the old label is gone')

	const asked = () => page.evaluate(() => window.__LB_AI_TEST__.permissionRequests)

	// 1. The answer arrives before the button is pressed: the common case is a server that
	//    already works, and asking about it silently is what saves the click.
	await editor.locator('.url-access--granted').waitFor()
	assert.equal(await editor.locator('.url-access--granted').textContent(), 'Host access granted.')
	assert.deepEqual(await asked(), [], 'the passive check asks Chrome without prompting')

	// 2. The user refuses. The press itself raises the dialog — there is no intermediate
	//    sentence with a second "grant" button behind it.
	await page.evaluate(() => window.__LB_AI_TEST__.setHostAccess('deny'))
	await check.click()

	const missing = editor.locator('.url-access--missing')
	await missing.waitFor()
	assert.equal(
		(await missing.textContent()).trim(),
		'Chrome has not granted access to llm.example.com:8080.',
		'the sentence names the host the grant is for',
	)
	assert.equal(await missing.locator('button').count(), 0, 'the button above asked, so it is also the retry')
	assert.doesNotMatch(await missing.textContent(), /grant host access/i)
	assert.equal(await editor.locator('.url-access--granted').count(), 0, 'a refusal replaces the tick')

	assert.deepEqual(await asked(), [['http://llm.example.com/*']], 'the click raised the prompt')

	// 3. Allowing it: the same press, the tick back, and one more prompt on the record.
	await page.evaluate(() => window.__LB_AI_TEST__.setHostAccess('granted'))
	await check.click()
	await editor.locator('.url-access--granted').waitFor()
	assert.equal(await editor.locator('.url-access--missing').count(), 0)
	assert.deepEqual(await asked(), [['http://llm.example.com/*'], ['http://llm.example.com/*']])

	// 4. The grant belongs to the origin, not the address. `ask` makes `contains` answer from
	//    the grants that exist, so what the tick shows from here is the real one.
	await page.evaluate(() => window.__LB_AI_TEST__.setHostAccess('ask'))

	await editor.locator('input[aria-label="Base URL"]').fill('http://llm.example.com:9090/v1')
	await page.waitForTimeout(120)
	assert.equal(await editor.locator('.url-access--granted').count(), 1, 'another port is the same grant')

	await editor.locator('input[aria-label="Base URL"]').fill('http://other.example.com/v1')
	await page.waitForFunction(() => document.querySelector('.url-access--granted') === null)
	// A host nobody has asked about stays quiet: typing an address must never read as a
	// refusal the user did not make.
	await page.waitForTimeout(120)
	assert.equal(await editor.locator('.url-access--missing').count(), 0, 'an unanswered grant is not a refusal')
}
