import assert from 'node:assert/strict'
import { expandSteps, localSettings, pagePath, waitForPageCount } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '33-read-page-url'

/**
 * Reading a URL is one call with two decisions inside it.
 *
 * `read_page` with a `url` asks whether to open the link, then whether the extension may
 * read that site, and only then returns text. The call stays open across both, so the page
 * is in the chat by the time the model answers — and a denial is an answer, not a reason
 * to guess. The shell then reads the section it needs from the same page.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The guide explains ', 'how to declare optional permissions.'],
		toolScript: (_body, index) => (index < 4 ? 'tool-call' : 'text'),
		toolCall: (body, index) => {
			if (index === 0) {
				return { name: 'read_page', arguments: JSON.stringify({ url: 'https://docs.example.org/permissions' }) }
			}
			if (index === 1) {
				return {
					name: 'shell',
					arguments: JSON.stringify({
						command: `toc -s "## Declaring optional permissions" ${pagePath(body)}`,
					}),
				}
			}
			if (index === 2) {
				return { name: 'shell', arguments: JSON.stringify({ command: `toc ${pagePath(body)}` }) }
			}
			// The same URL again: the chat already holds that document.
			return { name: 'read_page', arguments: JSON.stringify({ url: 'https://docs.example.org/permissions' }) }
		},
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				model: 'llama-3.2-3b-instruct',
				context: {
					compactionThreshold: 0.75,
					keepRecentTurns: 4,
					outputReserveRatio: 0.2,
					// Four reads plus the answer: the fixture default of 4 would cap this run.
					maxToolSteps: 6,
				},
				tools: {
					enabled: ['read_page', 'shell'],
					autoApprove: ['read_page', 'shell'],
				},
			}),
			hostAccess: 'ask',
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('Read the permissions guide and summarise it')
		await page.locator('button[aria-label="Submit"]').click()

		// First decision: allow the action. Nothing has opened yet.
		await page.waitForSelector('.tool__approval')
		assert.equal(await page.evaluate(() => window.__LB_AI_TEST__.opened.length), 0)
		await page.locator('.tool__approval button', { hasText: 'Allow' }).click()

		// The tab opens, and the second decision appears: may the extension read that site?
		await page.waitForSelector('.page-access')
		const openedUrls = await page.evaluate(() => window.__LB_AI_TEST__.opened)
		assert.deepEqual(openedUrls, ['https://docs.example.org/permissions'])

		// The model is not asked again while the user decides, and the card still offers
		// the manual path because the page is not in the chat yet.
		await page.waitForTimeout(400)
		assert.equal(server.requests.length, 1, 'the run must wait for the access decision')
		assert.equal(await page.locator('.tool__action').count(), 1)
		assert.equal(await page.locator('.tool__head .badge').textContent(), 'running')

		// The page the tool opened is what gets captured, with its own content.
		await page.evaluate(() =>
			window.__LB_AI_TEST__.setExtraction({
				url: 'https://docs.example.org/permissions',
				baseUrl: 'https://docs.example.org/',
				canonicalUrl: 'https://docs.example.org/permissions',
				title: 'Permissions - Docs',
				description: '',
				lang: 'en',
				faviconUrl: '',
				byline: '',
				publishedTime: '',
				selection: '',
				truncated: false,
				text: 'Declare optional host permissions to ask for access at runtime.',
				html: [
					'<html><head><title>Permissions - Docs</title></head><body><article>',
					'<h1>Permissions</h1>',
					'<h2>Declaring optional permissions</h2>',
					'<p>List the origins you may ask for in optional_host_permissions.</p>',
					'<h2>Asking at runtime</h2>',
					'<p>Call permissions.request from a click handler.</p>',
					'</article></body></html>',
				].join(''),
			}),
		)
		// Pressing the card's own button is the manual way through: it must finish the
		// request the tool is waiting on, not re-offer the chip and return. A dead button
		// here leaves the call waiting for the rest of the session.
		await page.locator('.tool__action button').click()

		await page.waitForFunction(() => document.body.innerText.includes('how to declare optional permissions.'))

		// The page joined the chat, and adding it opened the list.
		await waitForPageCount(page, 1)
		assert.match(await page.locator('.page-chip__title').textContent(), /Permissions - Docs/)
		await expandSteps(page)
		assert.equal(await page.locator('.tool__action').count(), 0)

		// The result is content, not an echo of the URL that was passed in.
		const fetched = toolResult(server.requests[1], 'read_page')
		assert.equal(fetched.added, true, JSON.stringify(fetched))
		assert.equal(fetched.page, 'p1', JSON.stringify(fetched))
		assert.match(fetched.text, /List the origins you may ask for/)
		assert.match(fetched.text, /Call permissions\.request/)
		assert.notEqual(fetched.text, 'https://docs.example.org/permissions')
		// The result names the call that reads more of it, rather than leaving a bare handle.
		assert.match(fetched.note, /toc -s/)

		// A section read returns that section and nothing else.
		const section = toolResult(server.requests[2], 'shell')
		assert.match(section.output, /## Declaring optional permissions/)
		assert.match(section.output, /List the origins/)
		assert.doesNotMatch(section.output, /Asking at runtime/)
		assert.doesNotMatch(section.output, /Call permissions\.request/)

		// And the heading list is what tells the model those sections exist.
		const outline = toolResult(server.requests[3], 'shell')
		assert.match(outline.output, /# Permissions — L\d+/)
		assert.match(outline.output, /## Declaring optional permissions — L\d+/)
		assert.match(outline.output, /## Asking at runtime — L\d+/)

		// The same URL again is a cache hit: no second tab, no second capture, no claim
		// that a page was added when the chat already held it.
		const cached = toolResult(server.requests[4], 'read_page')
		assert.equal(cached.ok, true, JSON.stringify(cached))
		assert.equal(cached.added, undefined, 'the page was already in the chat')
		assert.match(cached.text, /List the origins you may ask for/)
		assert.deepEqual(
			await page.evaluate(() => window.__LB_AI_TEST__.opened),
			['https://docs.example.org/permissions'],
			'only the first read opened a tab',
		)
		// The count on the bar is the page set, so it is the honest "still one page" check —
		// the menu itself may be shut by now.
		assert.equal(
			await page.locator('.pages-menu__trigger .menu-item__count').textContent(),
			'1',
			'one page, not a second copy',
		)
	} finally {
		await server.close()
	}
}

/**
 * The tool message for a given tool name in a recorded request, parsed.
 *
 * Older requests in the same conversation still carry earlier results, so the call is
 * matched by name rather than taken from the end of the list.
 */
function toolResult(body, toolName) {
	const messages = body.messages.filter((entry) => entry.role === 'tool')
	assert.ok(messages.length > 0, 'the tool result should be sent back to the model')
	const match = messages.findLast((entry) => (entry.tool_call_id ?? '').length > 0 && entry.name === toolName)
	const message = match ?? messages[messages.length - 1]
	const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
	try {
		return JSON.parse(content)
	} catch {
		// A `shell` result is the command's own text — the same string the provider puts in the
		// tool message — so it is not JSON, and parsing it as JSON would make every assertion
		// about the command's output dead.
		return { output: content }
	}
}
