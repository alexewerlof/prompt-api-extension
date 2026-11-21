import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '69-add-refusal'

/**
 * The row that refuses a page add names the place that fixes it — and stops being true when it is.
 *
 * A fresh install has no provider, so adding a page is refused. The sentence says Settings, so
 * Settings is the link: the word opens `settings.html#providers` instead of a Settings page the
 * user then has to search for the section in.
 *
 * The second half is the bug that row used to have. It stored the *words* it had been refused
 * with, so configuring a provider left "Add a provider in Settings before adding a page." on
 * screen over a workspace that already held one and had answered questions with it — nothing
 * re-read a sentence that was a claim about the app. The row stores the condition now and is
 * worded from the live settings, so fixing the cause removes it with no second add attempt.
 */
export async function run(ctx) {
	await ctx.open({})
	const { page } = ctx
	await page.waitForSelector('.app')

	// A fresh install: the banner says there is no model, and no add has been refused yet.
	assert.match(await page.locator('.notice--strip').first().textContent(), /No model is configured yet/i)
	assert.equal(await page.locator('.composer__error').count(), 0)

	// The add is refused, and the refusal is a sentence that names Settings.
	await page.locator('.pages-menu__trigger').click()
	await page.waitForSelector('.pages-menu__add')
	await page.locator('.pages-menu__add').click()
	const row = page.locator('.composer__error')
	await row.waitFor()
	assert.match(await row.textContent(), /Add a provider in Settings before adding a page\./)

	// The word is the link, and it opens that exact section rather than a Settings landing page.
	const link = row.locator('.notice__link')
	assert.equal(await link.count(), 1)
	assert.equal((await link.textContent())?.trim(), 'Settings')
	const before = await page.evaluate(() => window.__LB_AI_TEST__.opened.length)
	await link.click()
	await page.waitForFunction((previous) => window.__LB_AI_TEST__.opened.length > previous, before)
	const opened = await page.evaluate(() => window.__LB_AI_TEST__.opened.at(-1))
	assert.equal(new URL(opened).hash, '#providers')

	// Configuring a provider fixes it: the row and the banner both go, with no reload and no
	// second attempt at the add.
	await page.evaluate(
		(settings) => window.__LB_AI_TEST__.setSettings(settings),
		localSettings('http://127.0.0.1:1/v1'),
	)
	await page.waitForFunction(() => document.querySelectorAll('.composer__error').length === 0)
	await page.waitForFunction(() => !document.body.innerText.includes('No model is configured yet.'))
	// Nothing was added while the row was up: the refusal left the chat alone.
	assert.equal(await page.locator('.pages-menu__trigger .menu-item__count').textContent(), '0')
}
