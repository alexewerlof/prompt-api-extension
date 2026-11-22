import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '74-provider-late'

/**
 * A provider configured after the panel booted is picked up without reopening it.
 *
 * Two things went wrong together in the field. The chat was opened before any provider existed,
 * so its header named no model at all; and the repair that keeps a header true only looked at a
 * model that was *offered but stale*. The chat therefore kept answering "add a provider" to a
 * user who had just added one, and reopening the panel did not help because a restored chat is
 * the same chat.
 *
 * The panel now adopts a model whenever the chat has none and the settings offer one, so the
 * sentence the user read is never the only way forward.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({ chunks: ['A local server answered.'] })
	try {
		// Boot with no provider at all: the state a fresh profile is in, and the state a profile
		// was left in when a schema change used to rebuild the database.
		await ctx.open({
			settings: localSettings(server.endpoint, { providers: [], defaultModel: null }),
		})
		const { page } = ctx

		// An empty chat and no model: the composer says so and there is nothing to choose.
		await page.waitForSelector('.composer__input')
		assert.equal(await page.locator('.composer__model').count(), 1)
		const before = (await page.locator('.composer__model').textContent())?.trim() ?? ''
		assert.match(before, /Choose model/)

		// The user configures a provider in Settings. The write is the app's own: the shim's
		// `setSettings` stores the document and announces it on the database channel exactly as
		// the Settings page does, which is the fact the panel has to react to.
		await page.evaluate((next) => window.__LB_AI_TEST__.setSettings(next), localSettings(server.endpoint))

		// The name in the meta row is the model the next request will use — no reload, no second
		// chat, no click on the picker.
		await page.waitForFunction(() => {
			const name = document.querySelector('.composer__model')?.textContent?.trim()
			return Boolean(name) && !/Choose model/.test(name ?? '')
		})

		// And the turn really runs, which is the part the old build refused with "Add a provider".
		await page.locator('.composer__input').fill('Are you there?')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('A local server answered.'))

		assert.equal(await page.locator('.message__error').count(), 0)
		assert.equal(server.requests.length, 1)
		// The request names the model the panel adopted, so the header and the request agree.
		assert.equal(server.requests[0].model, 'fake-model')
	} finally {
		await server.close()
	}
}
