import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '24-settings-routes'

/** The rail's current row: one kit class, so the scenario names the state and not a page. */
const ACTIVE = '.nav-row--selected'

/**
 * The rail section lives in the fragment, so a refresh or a link keeps the section the user
 * was reading instead of dropping back to General.
 */
export async function run(ctx) {
	await ctx.openSettings({ settings: localSettings('http://127.0.0.1:1/v1') })
	const { page } = ctx

	// The bare URL is the landing route, and it stays bare.
	assert.equal(await page.evaluate(() => location.hash), '')
	assert.equal(await page.locator(ACTIVE).textContent(), 'General')

	// Choosing a section writes it to the fragment.
	await page.locator('.settings__nav-item:has-text("Templates")').click()
	await page.waitForSelector('.settings__content >> text=Prompt templates are saved prompts')
	assert.equal(await page.evaluate(() => location.hash), '#templates')

	// A refresh keeps the section.
	await page.reload()
	await page.waitForSelector('.settings')
	assert.equal(await page.evaluate(() => location.hash), '#templates')
	assert.equal(await page.locator(ACTIVE).textContent(), 'Templates')
	assert.equal(await page.locator('.settings__content >> text=Prompt templates are saved prompts').count(), 1)

	// A second section is a history entry, so Back returns to the previous one.
	await page.locator('.settings__nav-item:has-text("Context")').click()
	await page.waitForSelector('section.group:has-text("System prompt")')
	assert.equal(await page.evaluate(() => location.hash), '#context')
	await page.goBack()
	await page.waitForSelector('.settings__content >> text=Prompt templates are saved prompts')
	assert.equal(await page.evaluate(() => location.hash), '#templates')
	assert.equal(await page.locator(ACTIVE).textContent(), 'Templates')

	// A deep link opens its section directly, which is what the panel's gears use.
	const base = page.url().split('#')[0]
	await page.goto(`${base}#tools`)
	await page.waitForSelector('.settings')
	assert.equal(await page.locator(ACTIVE).textContent(), 'Tools')
	assert.equal(await page.evaluate(() => location.hash), '#tools')

	// A fragment that names no section opens General rather than a blank page.
	await page.goto(`${base}#mcp`)
	await page.waitForSelector('.settings')
	assert.equal(await page.locator(ACTIVE).textContent(), 'General')

	// A hand-typed name is matched case-insensitively.
	await page.goto(`${base}#Templates`)
	await page.waitForSelector('.settings')
	assert.equal(await page.locator(ACTIVE).textContent(), 'Templates')

	// An unknown section falls back to General and is rewritten, so the URL is never a dead end.
	await page.goto(`${base}#nope`)
	await page.waitForFunction(() => location.hash === '')
	assert.equal(await page.locator(ACTIVE).textContent(), 'General')
}
