import assert from 'node:assert/strict'
import { exampleTab, localSettings, waitForPageCount } from '../fixtures.mjs'

export const name = '61-file-highlight'

/**
 * The explorer colours a file by its extension, and reads a markdown file as a document.
 *
 * Colouring is the transcript's own highlighter over the same `--code-*` palette, so a chat's
 * `history.jsonl` reads like the JSON it is, and a `transcript.md` heading looks like a heading
 * in the panel. Only the extension decides: `/etc/passwd` has none and is printed exactly as it
 * was, and the Rendered/Raw switch exists only where there is a document to render.
 *
 * No model call is made — a page add is enough to write a chat and its log — so no server.
 */
export async function run(ctx) {
	await ctx.open({ settings: localSettings('http://127.0.0.1:1/v1'), tab: exampleTab })
	const panel = ctx.page
	await waitForPageCount(panel, 1)

	const explorer = await ctx.openExtra({ settings: localSettings('http://127.0.0.1:1/v1') }, '/files.html#/var/chats')
	await explorer.waitForSelector('.files__panes .files__pane--tree')

	const listing = explorer.locator('.files__pane--listing')
	const contents = explorer.locator('.files__pane--contents')

	/** The inline `color` of every span the contents pane painted. */
	const spanColors = () =>
		explorer.evaluate(() =>
			[...document.querySelectorAll('.files__pane--contents pre span')].map(
				(span) => span.getAttribute('style') ?? '',
			),
		)

	// ---- a chat log is JSON, one object per line ------------------------------------------
	await listing.locator('tbody tr').filter({ hasText: 'drwx' }).first().locator('.listing__name').click()
	await listing.locator('.listing__name', { hasText: 'history.jsonl' }).waitFor({ timeout: 15000 })
	await listing.locator('.listing__name', { hasText: 'history.jsonl' }).click()
	await explorer.waitForSelector('.files__pane--contents pre', { timeout: 15000 })

	const colors = await spanColors()
	assert.ok(
		colors.some((style) => style.includes('--code-attribute')),
		'a JSON key is coloured',
	)
	assert.ok(
		colors.some((style) => style.includes('--code-string')),
		'a JSON string is coloured',
	)
	// Painted, not reworded: the pane still shows the file's own characters.
	const log = await contents.locator('pre').textContent()
	assert.match(log, /"type":"chat\.created"/, 'the log still reads as the log')
	assert.match(log, /"type":"page\.attached"/, 'and carries every line')

	// ---- a markdown file is coloured, and can be read as a document ------------------------
	await explorer.goto(`${explorer.url().replace(/#.*$/, '')}#/var/chats/index.md`)
	await explorer.waitForSelector('.files__pane--contents pre', { timeout: 15000 })
	const markdown = await spanColors()
	assert.ok(
		markdown.some((style) => style.includes('--code-keyword')),
		'the heading is coloured',
	)

	await explorer.locator('.segmented__item', { hasText: 'Rendered' }).click()
	await explorer.waitForSelector('.content__document .markdown h1', { timeout: 15000 })
	assert.equal(await explorer.locator('.content__document .markdown h1').textContent(), 'Chats')

	// Raw is where it started, and the switch is a view rather than a different file.
	await explorer.locator('.segmented__item', { hasText: 'Raw' }).click()
	await explorer.waitForSelector('.files__pane--contents pre', { timeout: 15000 })
	assert.equal(await explorer.locator('.content__document').count(), 0, 'the document is gone again')
	assert.match(await contents.locator('pre').textContent(), /^# Chats/, 'and the source is back')

	// ---- nothing decides but the extension ------------------------------------------------
	await explorer.goto(`${explorer.url().replace(/#.*$/, '')}#/etc/passwd`)
	await explorer.waitForSelector('.files__pane--contents pre', { timeout: 15000 })
	assert.equal(await explorer.locator('.files__pane--contents pre span').count(), 0, 'passwd is printed')
	assert.equal(await explorer.locator('.segmented__item').count(), 0, 'and has no rendered reading')
	assert.match(await contents.locator('pre').textContent(), /^user:/, 'the file is unchanged')
}
