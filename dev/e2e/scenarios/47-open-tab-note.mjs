import assert from 'node:assert/strict'
import { localSettings, waitForPageCount } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '47-open-tab-note'

/** The note every prompt carries, and its three forms. */
const NOTE = /\[Open tab: "([^"]*)" (\S+) — (.*?)\]/

/**
 * The panel cannot see the page beside it, so each prompt carries one line naming that tab.
 * The line is frozen onto its own turn: a page the chat already holds is named by its handle,
 * a sibling page of one it holds is named as "from the same site", and a later tab never
 * rewrites what an earlier turn sent.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({ chunks: ['Noted', '.'] })
	try {
		// No `tab` in the config: the chat starts with no page, and the shim's tab on screen is
		// https://example.com/pricing — the page `addPage()` captures below.
		await ctx.open({ settings: localSettings(server.endpoint) })
		const { page } = ctx

		/**
		 * Send one prompt and wait for its answer to finish.
		 *
		 * The assistant bubble appears at the start of a run, not the end, so counting bubbles
		 * alone would let the next Submit land mid-stream — and a prompt submitted while the
		 * agent is busy is queued rather than sent, which would make the request counts race.
		 * The answer text plus the absence of Stop, checked in one polling predicate, is the
		 * only pair that cannot both hold before the run is over.
		 */
		const send = async (text, answers) => {
			await page.locator('.composer__input').fill(text)
			await page.locator('[aria-label="Submit"]').click()
			await page.waitForFunction((count) => {
				const bubbles = [...document.querySelectorAll('.message--assistant')]
				if (bubbles.length !== count) return false
				const answered = bubbles.at(-1)?.textContent?.includes('Noted.') ?? false
				return answered && document.querySelector('[aria-label="Stop generating"]') === null
			}, answers)
		}

		await send('What am I looking at?', 1)

		// The very page the note named joins the chat, then a second prompt is sent.
		await page.evaluate(() => window.__LB_AI_TEST__.addPage())
		await waitForPageCount(page, 1)
		await send('And what does it cost?', 2)

		// A sibling page of the one in the chat: still not in it, but p1 is from the same site.
		await page.evaluate(() =>
			window.__LB_AI_TEST__.navigateTab('https://example.com/pricing/enterprise', 'Enterprise pricing'),
		)
		await send('And the enterprise plan?', 3)

		assert.equal(server.requests.length, 3)
		const [first, second, third] = server.requests

		// Nothing was in the chat yet, so the first note says so.
		const firstTurn = first.messages.at(-1)
		assert.equal(firstTurn.role, 'user')
		assert.equal(firstTurn.content.match(NOTE)?.[3], 'not in this chat')

		// The page joined between the prompts, so the next note points at its handle — and at the
		// file it is read at now, because adding it also left the live bridge in the tab.
		const secondTurn = second.messages.at(-1)
		assert.equal(secondTurn.role, 'user')
		assert.equal(secondTurn.content.match(NOTE)?.[3], 'in this chat as p1, reading /live/p1.md')

		// The open tab is a sibling of that page, so the note names it as related instead of
		// leaving the model to open another tab for what it already has.
		const thirdTurn = third.messages.at(-1)
		assert.equal(thirdTurn.content.match(NOTE)?.[1], 'Enterprise pricing')
		assert.equal(thirdTurn.content.match(NOTE)?.[2], 'https://example.com/pricing/enterprise')
		assert.equal(thirdTurn.content.match(NOTE)?.[3], 'not in this chat; p1 is from the same site')

		// The explanation is in the prompt once per request, and the hint never varies with the
		// tab: a switch would otherwise rewrite the prefix every earlier turn paid for.
		assert.equal((first.messages[0].content.match(/## Open tab/g) ?? []).length, 1)
		assert.equal(second.messages[0].content, first.messages[0].content)
		assert.equal(third.messages[0].content, first.messages[0].content)

		// Navigating the tab and adding a page did not rewrite a turn that came before either.
		assert.deepEqual(second.messages.slice(0, first.messages.length), first.messages)
		assert.deepEqual(third.messages.slice(0, second.messages.length), second.messages)
	} finally {
		await server.close()
	}
}
