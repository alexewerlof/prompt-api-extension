import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '31-platform-settings'

/**
 * Chrome keeps this extension's shortcuts, updates and site permissions on its own pages, which no
 * extension can reproduce. The rail links to two of them — as the last rows of the menu, under a
 * divider, not in a pinned footer — so neither is a section and neither has a hash route. The
 * first row after the divider is this extension's own file explorer, which is why only the two
 * that leave carry the trailing external-link glyph.
 */
export async function run(ctx) {
	await ctx.openSettings({ settings: localSettings('http://127.0.0.1:1/v1') })
	const { page } = ctx

	// Every settings section is a rail row: General, Appearance, Model Providers, Templates,
	// Agents, Tools, Skills, Memory, Context, Site access.
	assert.equal(await page.locator('.settings__nav-item').count(), 10)
	assert.equal(await page.locator('.nav-row--selected').textContent(), 'General')

	// The leaving rows are the last items of the menu, right after the divider. The rail is
	// brand + seven sections + divider + three action rows, so the divider is fourth from the end.
	assert.equal(await page.locator('.settings__nav-action').count(), 3)
	assert.equal(await page.locator('.settings__nav > :nth-last-child(4)').getAttribute('class'), 'settings__divider')

	const files = page.locator('.settings__nav-action', { hasText: 'Files' })
	const platform = page.locator('.settings__nav-action', { hasText: 'Platform Settings' })
	const privacy = page.locator('.settings__nav-action', { hasText: 'Privacy and security' })
	assert.equal(await platform.count(), 1)
	assert.equal(await privacy.count(), 1)
	assert.equal(await files.textContent(), 'Files')
	assert.equal(await platform.textContent(), 'Platform Settings…')
	assert.equal(await privacy.textContent(), 'Privacy and security…')
	assert.equal(await platform.getAttribute('title'), 'Platform Settings…')
	assert.equal(await privacy.getAttribute('title'), 'Privacy and security…')
	// The explorer is a page of this extension, so it is not marked as a departure.
	assert.equal(await files.locator('.settings__nav-icon--trailing').count(), 0)
	// The harness supplies `chrome.runtime.id`, so every row is live here.
	assert.equal(await platform.isDisabled(), false)
	assert.equal(await privacy.isDisabled(), false)
	assert.equal(await files.isDisabled(), false)

	// The panel-sized window collapses the rail to icons: the labels go, and with them the trailing
	// external-link glyph. Each row keeps its own leading icon either way.
	assert.equal(await platform.locator('.settings__nav-label').isVisible(), false)
	assert.equal(await platform.locator('.settings__nav-icon--trailing').isVisible(), false)
	assert.equal(await platform.locator('svg').first().isVisible(), true)
	assert.equal(await files.locator('.settings__nav-label').isVisible(), false)
	await page.setViewportSize({ width: 1100, height: 900 })
	assert.equal(await platform.locator('.settings__nav-label').isVisible(), true)
	assert.equal(await platform.locator('.settings__nav-icon--trailing').isVisible(), true)
	// The external-link glyph trails the label, at the far edge of the row.
	const rowBox = await platform.boundingBox()
	const linkBox = await platform.locator('.settings__nav-icon--trailing').boundingBox()
	assert.ok(linkBox.x > rowBox.x + rowBox.width / 2, 'the external-link glyph is not trailing the label')

	// One click opens the explorer, and a second click focuses that tab instead of opening another.
	await files.click()
	await page.waitForFunction(() => window.__LB_AI_TEST__.opened.some((url) => url.endsWith('/files.html')))
	assert.match(await page.evaluate(() => window.__LB_AI_TEST__.opened.at(-1)), /\/files\.html$/)
	const before = await page.evaluate(() => window.__LB_AI_TEST__.opened.length)
	await files.click()
	await page.waitForFunction(() => window.__LB_AI_TEST__.updatedTabs.some((entry) => entry.active === true))
	assert.equal(await page.evaluate(() => window.__LB_AI_TEST__.opened.length), before)
	// And Settings itself stayed where it was, on the section it was showing.
	assert.equal(await page.evaluate(() => window.location.hash), '')

	await platform.click()
	await page.waitForFunction(() => window.__LB_AI_TEST__.opened.some((url) => url.startsWith('chrome://extensions/')))
	assert.equal(await page.evaluate(() => window.__LB_AI_TEST__.opened.at(-1)), 'chrome://extensions/?id=harness')

	await privacy.click()
	await page.waitForFunction(() =>
		window.__LB_AI_TEST__.opened.some((url) => url.startsWith('chrome://settings/content/siteDetails')),
	)
	assert.equal(
		await page.evaluate(() => window.__LB_AI_TEST__.opened.at(-1)),
		'chrome://settings/content/siteDetails?site=chrome-extension://harness',
	)
	await page.setViewportSize({ width: 520, height: 1100 })

	// Opening Chrome's pages leaves Settings where it was.
	assert.equal(await page.evaluate(() => window.location.hash), '')
	assert.equal(await page.locator('.nav-row--selected').textContent(), 'General')
}
