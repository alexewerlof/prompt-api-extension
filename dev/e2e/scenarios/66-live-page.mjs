import assert from 'node:assert/strict'
import { exampleTab, localSettings, waitForPageCount, waitForRequests } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '66-live-page'

/** The note every prompt carries, and the clause that says where today's page is read. */
const NOTE = /\[Open tab: "[^"]*" \S+ — (.*?)\]/

/** The page one step to the right of the one in the chat, as the tab shows it later. */
const sibling = {
	url: 'https://example.com/system/cpu',
	baseUrl: 'https://example.com/system/cpu',
	canonicalUrl: 'https://example.com/system/cpu',
	title: 'system.cpu',
	description: 'The system CPU API',
	lang: 'en',
	faviconUrl: '',
	byline: '',
	publishedTime: '',
	selection: '',
	truncated: false,
	aria: '',
	controls: 0,
	text: 'Reports logical processors.',
	html: '<html><body><article><h1>system.cpu</h1><p>Reports logical processors.</p></article></body></html>',
}

/**
 * A page that stays connected, and the files it is read at.
 *
 * A page block is frozen at capture, so "what does the page say now?" would otherwise need
 * another add. Instead the capture leaves a small script in the tab, the next prompt's note
 * names a live file, and the shell reads the page as it is at that moment — one tool call, no
 * grant, no second page.
 *
 * Three moments, in order:
 *
 * 1. the page in the chat, read at `/live/p1.md`;
 * 2. a sibling page the chat does not hold — following a link loads a new document, and a
 *    same-document move keeps the script, so the note names `/live/tab.md` instead of leaving
 *    `read_page` (a new tab and a permission) as the only way in;
 * 3. a navigation that replaces the document, which takes the script with it: `p1` then reads
 *    as the capture and says `live: false`, which is the part that has to be right.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['It', ' says', ' so.'],
		// Three questions, each followed by a tool call: the shell reads a live file each time.
		toolScript: (_body, index) => ([0, 2, 4].includes(index) ? 'tool-call' : 'text'),
		toolCall: (_body, index) => ({
			name: 'shell',
			arguments: JSON.stringify({ command: index === 2 ? 'cat /live/tab.md' : 'cat /live/p1.md' }),
		}),
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, { model: 'llama-3.2-3b-instruct' }),
			tab: exampleTab,
		})
		const { page } = ctx
		await waitForPageCount(page, 1)

		// The capture left the bridge behind, so the page answers on its own channel now. The badge
		// states two facts in two channels: green says the document answers, and the tick says the
		// open chat holds it.
		assert.equal(await page.evaluate(() => window.__LB_AI_TEST__.isLive()), true)
		const added = await page.evaluate(() => window.__LB_AI_TEST__.badge())
		assert.equal(added?.text, '✓')
		assert.equal(added?.color, '#1e8e3e')

		// A toolbar click on a page the chat already holds asks before it does anything.
		await page.evaluate(() => window.__LB_AI_TEST__.addPage(undefined, undefined, 'toolbar'))
		const box = page.locator('.page-access')
		await box.waitFor()
		assert.match(await box.textContent(), /already in this chat as p1/)
		assert.equal(await page.locator('.page-access__actions button').count(), 3)

		// The question names a page of *this* chat, so leaving for another one withdraws it — the
		// report was a box still on screen, offering to replace a p1 the new chat does not hold.
		await page.locator('[aria-label="New chat"]').click()
		await page.waitForFunction(() => document.querySelectorAll('.page-access').length === 0)
		await waitForPageCount(page, 0)
		assert.equal(await page.locator('.page-access').count(), 0, 'a new chat starts with no question')

		// Add it again to the new chat, then the box's Replace is exercised for real.
		await page.evaluate(() => window.__LB_AI_TEST__.addPage())
		await waitForPageCount(page, 1)
		await page.evaluate(() => window.__LB_AI_TEST__.addPage(undefined, undefined, 'toolbar'))
		await page.locator('.page-access').waitFor()

		// Replace captures again under the same handle: the chat still holds one page, and the
		// log records the removal and the new capture in that order.
		await page.locator('.page-access__actions button', { hasText: 'Replace' }).click()
		await page.waitForFunction(() => document.querySelectorAll('.page-access').length === 0)
		await waitForPageCount(page, 1)

		/** Send one prompt and wait for the turn it starts to finish. */
		const send = async (text, requests) => {
			await page.locator('.composer__input').fill(text)
			await page.locator('[aria-label="Submit"]').click()
			await waitForRequests(server, requests)
			await page.waitForFunction(
				() =>
					document.querySelector('[aria-label="Stop generating"]') === null &&
					document.querySelectorAll('.message--assistant').length > 0,
			)
		}

		/** The result of the last tool call the request carries, not an earlier replay of it. */
		const lastTool = (index) => server.requests[index].messages.filter((message) => message.role === 'tool').at(-1)

		// 1. The page the chat holds, read as it is now.
		await send('What does the page say right now?', 2)

		assert.ok(lastTool(1), 'the shell result should come back as a tool message')
		assert.match(lastTool(1).content, /live: true/)
		assert.match(lastTool(1).content, /Example Pricing/)

		// The page is named with the file it is read at, which is how the model discovers it.
		assert.equal(
			server.requests[0].messages.at(-1).content.match(NOTE)?.[1],
			'in this chat as p1, reading /live/p1.md',
		)

		// Nothing was appended: the block the first turn carries is still p1's own capture, so
		// the request only ever grew at the end.
		const block = server.requests[0].messages.find((message) => message.content.includes('## Page p1'))
		assert.ok(block, 'the turn should still carry p1’s frozen block')
		assert.equal((block.content.match(/## Page p\d/g) ?? []).length, 1)

		// 2. A sibling page, in the same document. It is not in the chat, so the note names the
		// page on screen instead — no add, no new tab, no permission.
		await page.evaluate(
			([url, title, extraction]) =>
				window.__LB_AI_TEST__.navigateTab(url, title, { keepBridge: true, extraction }),
			[sibling.url, sibling.title, sibling],
		)
		await send('And this one?', 4)

		assert.match(lastTool(3).content, /live: true/)
		assert.match(lastTool(3).content, /Reports logical processors/)
		assert.equal(
			server.requests[2].messages.at(-1).content.match(NOTE)?.[1],
			'not in this chat, reading /live/tab.md',
		)

		// The badge on that page is green **and** a plus: the script is there, the chat holds a
		// different page. This is the report that started the redesign — a tick here read as "this
		// page is in the chat", which it never was.
		const elsewhere = await page.evaluate(() => window.__LB_AI_TEST__.badge())
		assert.equal(elsewhere?.text, '+')
		assert.equal(elsewhere?.color, '#1e8e3e')

		// 3. A navigation that replaces the document: the script goes with it, so the chat's copy
		// is all that is left — and the file says which one it is. Another site, so the note has
		// nothing related to offer either.
		await page.evaluate(() => window.__LB_AI_TEST__.navigateTab('https://other.example.org/docs'))
		await send('And now?', 6)

		assert.ok(lastTool(5))
		assert.match(lastTool(5).content, /live: false/)
		assert.match(lastTool(5).content, /not the page as it is now/)
		// The note no longer claims a live read, so the model does not go looking for one.
		assert.equal(server.requests[4].messages.at(-1).content.match(NOTE)?.[1], 'not in this chat')

		// Orange and a plus: no script and not in the chat. Both channels moved, which is the
		// honest answer to a navigation that replaced the document.
		const gone = await page.evaluate(() => window.__LB_AI_TEST__.badge())
		assert.equal(gone?.text, '+')
		assert.equal(gone?.color, '#e8710a')
		// Every page so far is one the extension can read, so the button stays pressable; the
		// disabled state belongs to browser and extension pages alone.
		assert.equal(await page.evaluate(() => window.__LB_AI_TEST__.badgeEnabled()), true)
	} finally {
		await server.close()
	}
}
