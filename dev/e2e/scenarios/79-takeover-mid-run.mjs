import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '79-takeover-mid-run'

/**
 * Taking over a chat while the other window is still writing it.
 *
 * The reported bug: window A took a chat over from window B *mid-run* and nothing appeared — no
 * thinking, no tool call, no answer — and taking it back left the chat "halted" in a state the log
 * did not agree with. Two faults met:
 *
 * 1. **The winner kept its own copy.** `takeOverChat` returned early when the chat was already the
 *    one on screen, which is precisely what a hand-over creates: this window's copy is a snapshot
 *    from before the other window wrote anything. The log said three steps, the screen said one.
 * 2. **The loser's run ended as a Stop.** A hand-over is not the user pressing Stop, so recording
 *    it as `aborted` threw away the one thing worth keeping — that this answer may be continued.
 *    Worse, which exit the abort took (stream threw, or stream ended) decided the status, so the
 *    same gesture recorded `interrupted` one time and `aborted` the next.
 *
 * This scenario is deliberately slow: the point is a hand-over *mid-run*, and a response that
 * finishes first proves nothing. Each window is brought to the front before it is driven, because
 * Chrome throttles a background page's timers and the streaming commit is a timer.
 */
function waitForText(page, text, timeout = 25000) {
	return page
		.waitForFunction((expected) => document.body.innerText.includes(expected), text, {
			polling: 100,
			timeout,
		})
		.catch(async (error) => {
			const body = await page.evaluate(() => document.body.innerText).catch(() => '<unavailable>')
			throw new Error(
				`waited for ${JSON.stringify(text)}: ${error.message.split('\n')[0]}\nbody: ${JSON.stringify(body.slice(0, 300))}`,
			)
		})
}

export async function run(ctx) {
	// Eight chunks at 150 ms is a ~1.2 s answer; the report's failure needs a run that is still
	// streaming when the other window takes it, so this one is long enough to be reliably caught.
	const server = await startFakeModelServer({
		chunks: ['alpha ', 'bravo ', 'charlie ', 'delta ', 'echo ', 'foxtrot ', 'golf ', 'hotel ', 'india ', 'juliet '],
		delayFor: () => 250,
	})
	const title = `Handover ${Date.now()}`
	try {
		const config = { settings: localSettings(server.endpoint) }
		await ctx.open(config)
		const first = ctx.page

		await first.locator('.composer__input').fill(title)
		await first.locator('button[aria-label="Submit"]').click()
		await first.locator('.message--assistant').first().waitFor()
		await waitForText(first, 'alpha')

		// A retry is a new run over the same answer — the gesture in the report — and it is still
		// streaming when the hand-over happens.
		await first.locator('.message--assistant button', { hasText: 'Retry' }).first().click()
		await first.waitForSelector('button[aria-label="Stop generating"]', { timeout: 15000 })

		// Window B asks for the chat and takes it, mid-run.
		const second = await ctx.openExtra({ ...config, windowId: 2 }, '/side-panel.html')
		await second.waitForSelector('.app', { timeout: 20000 })
		await second.bringToFront()
		await second.locator('button[aria-label="Chat history"]').click()
		await second.locator('.history__main').first().click()
		await waitForText(second, 'Open in another window')
		await second.locator('.empty__actions button', { hasText: 'Take over here' }).click()
		await second.waitForSelector('.composer__input', { timeout: 20000 })

		// **1. The winner shows the log, not the copy it was holding.** The user turn appears once
		//    and the answer once — not a blank pane, and not a second copy of the chat.
		await waitForText(second, title)
		assert.deepEqual(
			await second.evaluate(() => ({
				user: document.querySelectorAll('.message--user').length,
				assistant: document.querySelectorAll('.message--assistant').length,
			})),
			{ user: 1, assistant: 1 },
			'the winner should show the folded log',
		)

		// **2. The answer the hand-over cut off is `interrupted`, and offered as Continue.** The word
		//    matters: `aborted` is a Stop and `continueRun` refuses one.
		await waitForText(second, 'Continue')
		const state = await second.evaluate(() => ({
			strip: document.querySelector('.notice--warn')?.innerText ?? '',
			text: document.body.innerText,
		}))
		assert.match(state.strip, /interrupted/i)
		assert.ok(!state.text.includes('juliet'), 'the hand-over should have caught a streaming answer')
		// No badge assertion: an interrupted answer whose parts never reached the log renders no
		// footer at all, so the word lives in the strip. What proves the status is step 3 —
		// `continueRun` refuses an `aborted` message, so a Stop could not finish the answer below.

		// The window that lost the chat stops and says so, rather than racing the winner.
		await waitForText(first, 'Open in another window')
		assert.equal(await first.locator('.composer__input').count(), 0)
		assert.equal(await first.locator('button[aria-label="Stop generating"]').count(), 0)

		// **3. Continue finishes the answer from the window that took the chat.**
		await second.locator('.notice--warn button', { hasText: 'Continue' }).click()
		await waitForText(second, 'juliet')
		assert.equal(await second.locator('.notice--warn').count(), 0)

		// **4. And taking it back re-reads the log.** The stale-copy bug was this window showing what
		//    it had when it went quiet, so the check is that the chat on screen is the folded log:
		//    one user turn and one assistant turn, and a composer that writes.
		//
		//    The *text* is deliberately not asserted here. Until the harness owns the loop both windows
		//    can still append — the losing one flushes its `turn.finished` after it was told to stop —
		//    so the fold's last word for that message depends on which document's write landed second.
		//    That is the race the single writer removes (`ARCHITECTURE.md` §5), and asserting past it
		//    would only make this scenario flaky about a fact it cannot control.
		await first.bringToFront()
		await first.locator('.empty__actions button', { hasText: 'Take over here' }).click()
		await first.waitForSelector('.composer__input', { timeout: 20000 })
		await waitForText(first, title)
		assert.deepEqual(
			await first.evaluate(() => ({
				user: document.querySelectorAll('.message--user').length,
				assistant: document.querySelectorAll('.message--assistant').length,
			})),
			{ user: 1, assistant: 1 },
			'the chat came back as something other than the folded log',
		)
	} finally {
		await server.close()
	}
}
