import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '63-agent-tools'

/**
 * An agent narrows the harness, and the narrowing is visible in the request.
 *
 * Three promises, in the order they can break:
 *
 * 1. the tool definitions the request carries are the user's set **intersected** with the
 *    agent's, and the meter counts the same set;
 * 2. the agent's instructions are appended to the shared system prompt, never replacing it;
 * 3. the choice is committed when the prompt is sent, so flipping back before sending writes
 *    no line and changes no byte of what a previous turn already sent.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({ chunks: ['ok'] })
	try {
		await ctx.open({ settings: localSettings(server.endpoint) })
		const { page } = ctx

		// The agent is a name in the row under the prompt, beside the model, and it says `Ask`
		// until the chat is pointed at another one — the default is an agent, not an empty slot.
		assert.equal(await page.locator('.composer__agent .menu-item__value').textContent(), 'Ask')
		await page.locator('.composer__agent').click()
		await page.waitForSelector('.popover')

		// The menu searches, like the model picker beside it: a query that matches nothing says so.
		await page.locator('.popover__header input').fill('zzz')
		assert.equal(await page.locator('.popover__empty').textContent(), 'No agents match.')
		await page.locator('.popover__header input').fill('scraper')

		// Picking one closes the menu and names it in the row; nothing is committed yet.
		await page.locator('.popover__item--stacked', { hasText: 'Secure page scraper' }).click()
		await page.waitForFunction(
			() => document.querySelector('.composer__agent .menu-item__value')?.textContent === 'Secure page scraper',
		)

		// The tools pill counts the agent's intersection: it allows `read_page` and `shell` only.
		await page.locator('.tools-menu__trigger').click()
		await page.waitForSelector('.popover')
		assert.equal(await page.locator('.tools-menu__trigger .menu-item__count').textContent(), '2')
		await page.keyboard.press('Escape')

		await page.locator('.composer__input').fill('Summarise this page.')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('ok'))

		const body = server.requests.at(-1)
		assert.ok(body, 'the turn must have been sent')
		const system = body.messages[0].content

		// Appended, not replaced: the shared prompt's rules are still there, and the agent's
		// paragraph comes after them.
		assert.match(system, /You are Local Browser AI/)
		assert.match(system, /You extract facts from a single page/)
		assert.ok(
			system.indexOf('You are Local Browser AI') < system.indexOf('You extract facts'),
			'the agent appends after the shared prompt',
		)

		// The tool set is the intersection, not the agent's list alone and not the user's alone.
		const offered = body.tools.map((tool) => tool.function.name)
		assert.ok(offered.includes('read_page'), 'the agent allows read_page')
		assert.ok(offered.includes('shell'), 'the agent allows the shell')
		assert.equal(offered.includes('search_web'), false, 'the agent does not allow search_web')
		assert.equal(offered.includes('remember'), false, 'nor the note writer')

		// The chat remembers the agent, so a second turn uses it without the menu being touched.
		// That is the promise a reload would also show — `29-restore-chat` covers restoring a
		// panel — and asserting it here keeps this scenario about the tool set and the prompt.
		await page.locator('.composer__input').fill('And once more, same agent.')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.match(/ok/g)?.length >= 2)

		const second = server.requests.at(-1)
		assert.match(second.messages[0].content, /You extract facts from a single page/)
		const secondTools = second.tools.map((tool) => tool.function.name)
		assert.equal(secondTools.includes('search_web'), false, 'the chat kept the agent’s narrowing')

		// Going back to Ask and sending again is a new fact, so it is a new request: the default
		// agent has a paragraph of its own, the scraper's is gone, and the whole tool set is back.
		await page.locator('.composer__agent').click()
		await page.waitForSelector('.popover')
		await page.locator('.popover__item--stacked', { hasText: 'Ask' }).click()
		await page.locator('.composer__input').fill('And now with every tool.')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.match(/ok/g)?.length >= 3)

		const third = server.requests.at(-1)
		assert.doesNotMatch(third.messages[0].content, /You extract facts from a single page/)
		assert.match(third.messages[0].content, /Answer the question from what this chat holds/)
		const thirdTools = third.tools.map((tool) => tool.function.name)
		assert.ok(thirdTools.includes('search_web'), 'Ask narrows nothing, so the user’s whole set comes back')
	} finally {
		await server.close()
	}
}
