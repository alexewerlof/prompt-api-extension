import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '64-skills-block'

/**
 * The skills catalogue: one line per enabled skill, sent once, never the bodies.
 *
 * The block is part of the system prompt, so the two things that can go wrong are both about
 * the prefix: it must not carry a body (a skill is read with the shell, not pasted in), and it
 * must depend on the *set* of enabled skills and nothing else — not the clock, not the listing
 * order — or every turn would throw away the cached prefix.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({ chunks: ['ok'] })
	try {
		await ctx.open({ settings: localSettings(server.endpoint) })
		const { page } = ctx

		// A new chat starts with the built-in skills on, and the pill says how many.
		assert.equal(await page.locator('.skills-menu__trigger .menu-item__label').textContent(), 'Skills')
		assert.equal(await page.locator('.skills-menu__trigger .menu-item__count').textContent(), '3')

		await page.locator('.composer__input').fill('Read the long document.')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('ok'))

		const first = server.requests.at(-1).messages[0].content
		assert.match(first, /## Skills/)
		// The catalogue names a path to read, and the rule that a skill is instructions rather
		// than data, stated once for the whole block.
		assert.match(first, /toc <path>/)
		assert.match(first, /not data about the user/)
		assert.match(first, /\/usr\/share\/skills\/long-document\/SKILL.md/)
		// The body is not in the prompt: only the model's own `toc` brings it in.
		assert.doesNotMatch(first, /Pick the two or three sections/, 'a skill body must not be inlined')
		// Sorted by id, so the block depends on the set rather than on how the filesystem listed it.
		const order = ['injection-check', 'long-document', 'search-results'].map((id) => first.indexOf(`- ${id} `))
		assert.ok(
			order.every((index) => index > 0),
			'every built-in skill is listed',
		)
		assert.deepEqual(
			order,
			[...order].sort((a, b) => a - b),
			'the rows are sorted by id',
		)

		// Turning one off removes exactly one row and one count, and the next request carries
		// the shorter block — the selection is per chat, committed with the prompt.
		await page.locator('.skills-menu__trigger').click()
		await page.waitForSelector('.set-tree')
		await page.locator('.set-tree__toggle:has-text("Built-in")').click()
		await page.waitForSelector('.set-tree__row:has-text("injection-check")')
		await page.locator('.set-tree__row:has-text("injection-check") .checkbox').click()
		await page.waitForFunction(
			() => document.querySelector('.skills-menu__trigger .menu-item__count')?.textContent === '2',
		)
		await page.keyboard.press('Escape')

		await page.locator('.composer__input').fill('Again, without the injection skill.')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.match(/ok/g)?.length >= 2)

		const second = server.requests.at(-1).messages[0].content
		assert.match(second, /## Skills/)
		assert.match(second, /long-document/)
		assert.doesNotMatch(second, /injection-check/)

		// Nothing before the block moved: the shared prompt is byte-identical between the two
		// requests, which is what keeps the provider's cache worth having.
		const prefix = first.slice(0, first.indexOf('## Skills'))
		assert.equal(second.slice(0, second.indexOf('## Skills')), prefix)

		// A reload brings the shorter selection back, because it was written with the turn.
		await page.reload()
		await page.waitForSelector('.composer__input')
		assert.equal(await page.locator('.skills-menu__trigger .menu-item__count').textContent(), '2')
	} finally {
		await server.close()
	}
}
