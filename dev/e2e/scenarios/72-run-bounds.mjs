import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '72-run-bounds'

/**
 * Each bound has its own switch, and switching one off says what that costs.
 *
 * Both bounds default to on. Turning one off is allowed — a user watching a run may want the
 * loop to keep going — but it is the state in which a small model can get stuck for hours, so
 * the card says so, and the sentence changes with the switches rather than being stored.
 */
export async function run(ctx) {
	await ctx.openSettings({
		settings: localSettings('http://127.0.0.1:1/v1', {
			context: {
				compactionThreshold: 0.75,
				keepRecentTurns: 4,
				outputReserveRatio: 0.2,
				maxToolSteps: 6,
				stepLimitEnabled: false,
				timeLimitEnabled: false,
				maxRunSeconds: 60,
			},
		}),
	})
	const { page } = ctx

	await page.locator('.settings__nav-item:has-text("General")').click()
	await page.waitForSelector('.settings__content >> text=Run limits')

	const stepSwitch = page.getByRole('switch', { name: 'Step limit' })
	const timeSwitch = page.getByRole('switch', { name: 'Time limit' })
	const ranges = page.locator('input[type="range"]')
	assert.equal(await ranges.count(), 2)

	// Both off: the warning names the loop, the hours and the electricity, and both sliders are
	// inert because the switches that own them say the value is not used.
	assert.equal(await stepSwitch.getAttribute('aria-checked'), 'false')
	assert.equal(await timeSwitch.getAttribute('aria-checked'), 'false')
	assert.equal(await ranges.nth(0).isDisabled(), true, 'the step slider follows its switch')
	assert.equal(await ranges.nth(1).isDisabled(), true, 'the time slider follows its switch')
	const bothOff = await page.locator('.notice--warn').textContent()
	assert.match(bothOff, /Both limits are off/)
	assert.match(bothOff, /loop/)
	assert.match(bothOff, /hours/)
	assert.match(bothOff, /electricity/)

	// The step bound back on leaves the time bound as the only gap, so the sentence changes.
	await stepSwitch.click()
	await page.waitForFunction(
		() =>
			document.querySelector('[role="switch"][aria-label="Step limit"]')?.getAttribute('aria-checked') === 'true',
	)
	assert.match(await page.locator('.notice--warn').textContent(), /time limit off/)
	assert.equal(await ranges.nth(0).isDisabled(), false)
	assert.equal(await ranges.nth(1).isDisabled(), true)

	// Both on again: no warning at all, and both sliders usable.
	await timeSwitch.click()
	await page.waitForFunction(() => document.querySelectorAll('.notice--warn').length === 0)
	assert.equal(await ranges.nth(1).isDisabled(), false)

	// The switches are settings, not view state: a reload keeps them. Settings are written on a
	// short debounce, so a reload too soon would drop the write rather than prove it happened.
	await page.waitForFunction(() => window.__LB_AI_TEST__.currentSettings()?.context?.timeLimitEnabled === true)
	await page.waitForTimeout(400)
	await page.reload()
	await page.waitForSelector('.settings')
	await page.locator('.settings__nav-item:has-text("General")').click()
	await page.waitForSelector('.settings__content >> text=Run limits')
	const stored = await page.evaluate(() => window.__LB_AI_TEST__.readSettings())
	assert.equal(stored.context.stepLimitEnabled, true, 'the step switch persisted')
	assert.equal(stored.context.timeLimitEnabled, true, 'the time switch persisted')
}
