import assert from 'node:assert/strict'
import { exampleTab, localSettings, waitForPageCount } from '../fixtures.mjs'

export const name = '59-explorer-sync'

/**
 * The explorer and the panel read the same database, and agree while both are open.
 *
 * This is the bug that started the change: a page added in the panel did not appear in the
 * file explorer, and a chat deleted in the explorer stayed in history — because the tree was
 * a second store written at capture time, in a page that had loaded it once.
 *
 * Now a chat's directory *is* the database: `history.jsonl` is its log, and `pages/` is a tree
 * of the page records named by the address each came from. So a page added in the panel is
 * visible in a second, already-open page, and deleting the chat's directory deletes the chat.
 */
export async function run(ctx) {
	await ctx.open({ settings: localSettings('http://127.0.0.1:1/v1'), tab: exampleTab })
	const panel = ctx.page
	await waitForPageCount(panel, 1)

	// A second page, same profile: the explorer. It is open *before* anything else happens, so
	// what it shows later can only have come from the database.
	const explorer = await ctx.openExtra({ settings: localSettings('http://127.0.0.1:1/v1') }, '/files.html#/var/chats')
	await explorer.waitForSelector('.files__panes .files__pane--tree')

	const listing = explorer.locator('.files__pane--listing')
	const openInListing = async (name) => {
		const row = listing.locator('.listing__name', { hasText: name }).first()
		await row.waitFor({ timeout: 15000 })
		await row.click()
	}

	// The chat directory exists, and it holds the log and the pages — no capture-time copy.
	const chatDir = listing.locator('tbody tr').filter({ hasText: 'drwx' }).first()
	await chatDir.locator('.listing__name').click()
	await listing.locator('.listing__name', { hasText: 'history.jsonl' }).waitFor({ timeout: 15000 })

	const names = await listing.locator('.listing__name').allInnerTexts()
	assert.ok(names.includes('transcript.md'), 'the transcript is rendered from the log')
	assert.ok(names.includes('pages'), 'the chat projects its pages')
	assert.ok(!names.some((name) => name.startsWith('.incoming')), 'there is no capture quarantine')

	// The log is the chat, line by line.
	await openInListing('history.jsonl')
	await explorer.waitForSelector('.files__pane--contents >> text=chat.created', { timeout: 15000 })
	const jsonl = await explorer.locator('.files__pane--contents').innerText()
	assert.match(jsonl, /"type":"chat\.created"/, 'the log opens with the chat')
	assert.match(jsonl, /"type":"page\.attached"/, 'and records the page the chat holds')

	// The page is readable where its address says it is: `pages/<host>/<path>-<stamp>.md`.
	await openInListing('pages')
	await openInListing('example.com')
	const pageFile = listing.locator('.listing__name', { hasText: 'pricing-' }).first()
	await pageFile.waitFor({ timeout: 15000 })
	assert.match(await pageFile.innerText(), /^pricing-\d{8}-\d{6}\.md$/, 'the file is named by its address')
	await pageFile.click()
	await explorer.waitForSelector('.files__pane--contents >> text=Example Pricing')

	// Deleting the chat's directory deletes the chat, because they are one thing.
	await explorer.goto(`${explorer.url().replace(/#.*$/, '')}#/var/chats`)
	await listing.locator('.listing__name', { hasText: 'index.md' }).first().waitFor({ timeout: 15000 })
	const row = listing.locator('tbody tr').filter({ hasText: 'drwx' }).first()
	await row.locator('button[aria-label^="Delete"]').click()
	await row.locator('button:has-text("Delete folder")').click()
	await listing.locator('tbody tr').filter({ hasText: 'drwx' }).waitFor({ state: 'detached', timeout: 15000 })

	// The panel's own store agrees: the chat is gone from the database, not only from the tree.
	const remaining = await panel.evaluate(async () => {
		const name = window.__LB_AI_TEST__.dbName
		const db = await new Promise((resolve, reject) => {
			const request = indexedDB.open(name)
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const chats = await new Promise((resolve, reject) => {
			const request = db.transaction('chats', 'readonly').objectStore('chats').count()
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		db.close()
		return chats
	})
	assert.equal(remaining, 0, 'deleting the directory deleted the chat record')
}
