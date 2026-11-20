import assert from 'node:assert/strict'
import { exampleTab, localSettings, waitForPageCount } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '61-chat-footprint'

/**
 * A drawer row says what a chat cost, not only how many messages it holds.
 *
 * The point is the decision the drawer exists for — "which chat can I afford to delete?" — so
 * the second line carries the files the chat owns and the bytes a delete frees: its log, its
 * compacted summary and every captured page or paste. `transcript.md` contributes nothing,
 * because it is rendered from the log that is already counted; that arithmetic is unit-tested
 * in `listChatFootprints`, and this scenario covers what the unit test cannot: that the
 * figure reaches the row, and that a chat with nothing attached says nothing about files.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({ chunks: ['Ten', ' euros', ' a', ' month', '.'] })
	// The harness profile is reused between runs, so each chat needs a unique title.
	const withPage = `Footprint page ${Date.now()}`
	const withoutPage = `Footprint plain ${Date.now()}`
	try {
		await ctx.open({ settings: localSettings(server.endpoint), tab: exampleTab })
		const { page } = ctx

		// A chat that holds one captured page and one exchange.
		await waitForPageCount(page, 1)
		await page.locator('.composer__input').fill(withPage)
		await page.locator('[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('Ten euros a month.'))

		// A second chat with the same number of messages and nothing attached.
		await page.locator('[aria-label="New chat"]').click()
		await page.waitForFunction(() => document.querySelectorAll('.message--user').length === 0)
		assert.equal(
			await page.locator('.pages-menu__trigger .menu-item__count').textContent(),
			'0',
			'a new chat starts with no pages',
		)
		await page.locator('.composer__input').fill(withoutPage)
		await page.locator('[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('Ten euros a month.'))

		// A third, empty chat: the newest one is not a row, exactly as a chat with no messages
		// is not, and waiting for its title proves the appends above reached the database.
		await page.locator('[aria-label="New chat"]').click()
		await page.waitForFunction(() => document.querySelector('.header__title')?.textContent === 'New chat')

		await page.locator('[aria-label="Chat history"]').click()
		await page.waitForSelector('.history__meta')

		// Two rows: the chat being typed in holds no messages yet, so it is not one of them.
		assert.equal(await page.locator('.history').count(), 2)

		const metaOf = (title) => page.locator('.history', { hasText: title }).locator('.history__meta')
		const size = String.raw`\d+(?:\.\d+)? (?:B|KB|MB)`

		// The chat with a page states the message count, the file, and the bytes a delete frees.
		const pageMeta = metaOf(withPage)
		assert.match(await pageMeta.textContent(), new RegExp(`^just now · 2 messages · 1 file · ${size}$`))
		// Its tooltip names what the bag of files is made of, which is what "1 file" cannot say.
		assert.match(await pageMeta.getAttribute('title'), new RegExp(`^2 messages · 1 page · ${size} stored$`))

		// The chat with nothing attached is the common case: no file figure at all, because a
		// line spent on "0 files" would say nothing, and its size is still stated.
		const plainMeta = metaOf(withoutPage)
		const plain = await plainMeta.textContent()
		assert.match(plain, new RegExp(`^just now · 2 messages · ${size}$`))
		assert.doesNotMatch(plain, /file/)
		assert.match(await plainMeta.getAttribute('title'), new RegExp(`^2 messages · ${size} stored$`))
	} finally {
		await server.close()
	}
}
