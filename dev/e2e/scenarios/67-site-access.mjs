import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '67-site-access'

/**
 * Settings → Site access lists what Chrome has granted and gives one up on request.
 *
 * The two grants start from the two ways a grant is ever made: the seeded provider means its
 * origin was granted when the server was saved, and `grantedOrigins` stands in for a page added
 * to a chat. The third arrives mid-scenario from `grantHostAccess`, which is the same event the
 * browser fires for another window — the list has to follow it with no click here.
 */
export async function run(ctx) {
	await ctx.openSettings({
		settings: localSettings('http://127.0.0.1:1/v1'),
		grantedOrigins: ['https://unused.example/*'],
	})
	const { page } = ctx

	await page.locator('.settings__nav-item:has-text("Site access")').click()
	await page.waitForSelector('section.group:has-text("Granted sites") .row-item')

	const rows = page.locator('section.group:has-text("Granted sites") .row-item')
	assert.equal(await rows.count(), 2)

	// Sorted, and each row names the pattern a removal takes, as the page's own text.
	assert.deepEqual(await rows.locator('.row-item__title').allTextContents(), [
		'http://127.0.0.1/*',
		'https://unused.example/*',
	])

	// The one a saved server uses says so; one nothing explains says nothing rather than guessing.
	const providerRow = rows.filter({ hasText: '127.0.0.1' })
	const unusedRow = rows.filter({ hasText: 'unused.example' })
	assert.equal(await providerRow.locator('.row-item__desc').textContent(), 'Model server · Fake local server')
	assert.equal(await unusedRow.locator('.row-item__desc').count(), 0)

	// The shim holds grants in the order they were made, so compare them as a set.
	const held = async () => (await page.evaluate(() => window.__LB_AI_TEST__.grantedHosts())).sort()

	// Remove asks in the row it is about, and Cancel leaves the grant alone. The resting action
	// is a glyph, so it is named by its `aria-label` rather than by a word.
	await unusedRow.locator('button[aria-label]').click()
	assert.equal(await unusedRow.locator('.row-item__desc').textContent(), 'Remove access to unused.example?')
	await unusedRow.locator('button:has-text("Cancel")').click()
	assert.equal(await rows.count(), 2)
	assert.deepEqual(await held(), ['http://127.0.0.1/*', 'https://unused.example/*'])

	// Answering it takes the grant away and says so.
	await unusedRow.locator('button[aria-label]').click()
	await unusedRow.locator('.button--danger').click()
	await page.waitForSelector('.notice--good')
	assert.equal(await page.locator('.notice--good').textContent(), 'Access to unused.example was removed.')
	assert.equal(await rows.count(), 1)
	assert.deepEqual(await held(), ['http://127.0.0.1/*'])

	// A grant made elsewhere reaches the list without a reload.
	await page.evaluate(() => window.__LB_AI_TEST__.grantHostAccess('https://new.example/*'))
	await page.waitForSelector('section.group:has-text("Granted sites") .row-item:has-text("new.example")')
	assert.equal(await rows.count(), 2)

	// Emptying it leaves the explanation, not a blank card.
	for (const pattern of ['http://127.0.0.1/*', 'https://new.example/*']) {
		const row = rows.filter({ hasText: pattern })
		await row.locator('button[aria-label]').click()
		await row.locator('.button--danger').click()
		await row.waitFor({ state: 'detached' })
	}
	assert.deepEqual(await held(), [])
	const empty = page.locator('section.group:has-text("Granted sites") .empty-text')
	await page.waitForSelector('section.group:has-text("Granted sites") .empty-text')
	assert.match(await empty.textContent(), /^No sites have been granted\./)
}
