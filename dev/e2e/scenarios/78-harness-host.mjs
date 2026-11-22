import assert from 'node:assert/strict'
import { exampleTab, localSettings, waitForPageCount } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '78-harness-host'

/**
 * The harness document owns the run, and the panel is a view of it.
 *
 * This is the whole of phase 3 in one scenario, and it has to run in the cheap suite because
 * everything the migration rests on is a fact about **two documents**. A real extension gets the
 * second one from `chrome.offscreen`, which does not exist outside an extension — so before this
 * the only place it could be checked was `e2e:ext`, once, at the end.
 *
 * It can be checked here because the harness is an ordinary page: two pages in one browser context
 * share `BroadcastChannel` and IndexedDB exactly as the panel and the offscreen document do, and a
 * page's script cannot tell which one it is running in. `config.harness` opens it (see
 * `dev/e2e/run.mjs`), and the shim answers the panel's `getContexts` probe from the marker the page
 * leaves. Only `createDocument` is simulated, because a page cannot open another page.
 *
 * The chain, and each link is a separate claim:
 *
 * 1. the panel's probe finds the host, and the host says it owns the log (`ownsLog`);
 * 2. the panel believes it and says so at boot — `run host: ready … owns the run`;
 * 3. a prompt typed in the panel is **run by the host**: the host's own snapshot holds the finished
 *    messages, which a view never builds for a run it did not run;
 * 4. two documents see one database, which is what makes the log the single record;
 * 5. **closing the panel mid-answer still produces a finished answer**, read back from a third page
 *    after the panel is gone — the promise the migration exists for, and the one thing a
 *    panel-resident loop could never do;
 * 6. a panel that reopens finds the host already up, attaches to it, and shows the transcript it
 *    did not produce;
 * 7. and with no host at all the panel runs the loop itself, which is a web build's situation and
 *    must never become a broken panel.
 */
export async function run(ctx) {
	// The second request is slowed down so the panel can be closed while it streams: one chunk
	// every 250 ms is seconds of answer to close a page inside.
	const server = await startFakeModelServer({
		chunks: ['The host is up.', 'Still', ' here', ' with', ' nobody', ' ', 'watching', '.'],
		delayFor: (body, index) => (index === 1 ? 250 : 10),
	})
	const settings = localSettings(server.endpoint, { model: 'llama-3.2-3b-instruct' })
	try {
		// Every page gets the same config, because the shim seeds `chrome.storage` from it and the
		// database name comes from the scenario: two documents of one browser, one app.
		//
		// The `tab` is a page the browser queued for this panel, which is how a context-menu or
		// toolbar add reaches it. It is here to prove the thing a view is most likely to get wrong:
		// adding a page is the **panel's** job even when the host runs the turn, so the boot wiring
		// that drains it must not be skipped just because a host owns the log.
		await ctx.open({ settings, harness: true, tab: exampleTab })
		const { page, harness } = ctx
		assert.ok(harness, 'the run host page should be open')

		// 1. The panel's own probe answers "yes" — the same question the worker asks in an
		//    extension, answered from the marker the host page leaves.
		const probe = await page.evaluate(async () => {
			const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
			const exists = await chrome.offscreen.hasDocument()
			return { contexts: contexts.length, exists }
		})
		assert.deepEqual(probe, { contexts: 1, exists: true })

		// 2. The host answers over the channel, from its own document, and claims the log. The
		//    claim is the fact the panel reads to decide whether it runs the loop at all.
		const heard = await ask(page, { type: 'ping' })
		assert.ok(heard, 'the host did not answer on the channel')
		assert.equal(heard.ready, true)
		assert.equal(heard.ownsLog, true, 'the host must claim the log, or the panel keeps it')
		assert.match(heard.href, /harness\.html$/)
		// The shim has a session area of its own, so the host must use it rather than the worker
		// transport — `injected` here would mean it thought it was an offscreen document.
		assert.equal(heard.session, 'chrome')
		assert.equal(heard.failure, undefined)

		// 3. The panel found it and said so. That boot line is the only place "which document owns
		//    the loop" is observable, and the fact a report about this migration starts from.
		await page.waitForSelector('.composer__input')
		const boot = ctx.logs.filter((line) => line.includes('run host:')).join('\n')
		assert.match(boot, /run host: ready at .*owns the run/, `the panel did not claim the host: ${boot}`)

		// 3b. A page the browser queued for this panel reaches the chat, and it reaches it through
		//     the **host**: the panel captures (it holds the tab gesture) and asks the host to append,
		//     because a view that wrote the page itself would be the second writer again.
		await waitForPageCount(page, 1)
		const withPage = await waitForSnapshot(page, (snapshot) => snapshot?.pages?.length === 1)
		assert.equal(withPage.pages[0].url, exampleTab.url, 'the host should hold the page the panel added')
		assert.ok(
			withPage.pages[0].messageId == null,
			'a page no turn has carried yet is pending, so it has no message',
		)

		// 4. A prompt typed in the panel is run by the host. The panel shows the answer because the
		//    host pushes snapshots to it — and the host's own snapshot is where the run is.
		await page.locator('.composer__input').fill('Is the host up?')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('The host is up.'))
		assert.equal(await page.locator('.message--assistant').count(), 1)

		const ran = await waitForSnapshot(
			page,
			(snapshot) =>
				snapshot?.conversation?.messages?.length === 2 &&
				snapshot.conversation.messages[1].status === 'complete' &&
				snapshot.run?.status === 'idle',
		)
		const conversation = ran.conversation
		assert.equal(conversation.messages[0].role, 'user')
		assert.equal(conversation.messages[1].role, 'assistant')
		assert.equal(conversation.messages[1].status, 'complete')
		// A numbered chat and a finished run: both are written by whoever ran the turn, and the
		// panel only ever renders them.
		assert.match(conversation.id, /^\d+$/, `the host did not number the chat: ${conversation.id}`)
		assert.equal(ran.run?.status, 'idle')
		assert.ok(ran.run?.outputTokens > 0, 'the run row should carry the provider’s own usage')

		// 5. Two documents, one database — the precondition every projection rests on. Read by a
		//    *different* page here, which is what "shared" means.
		const visible = await harness.evaluate(async () => {
			const name = globalThis.__LB_AI_TEST__?.dbName
			if (!name) return { error: 'no database name in this document' }
			const open = indexedDB.open(name)
			const db = await new Promise((resolve, reject) => {
				open.onsuccess = () => resolve(open.result)
				open.onerror = () => reject(open.error)
			})
			try {
				const chats = await new Promise((resolve, reject) => {
					const request = db.transaction('chats', 'readonly').objectStore('chats').getAll()
					request.onsuccess = () => resolve(request.result)
					request.onerror = () => reject(request.error)
				})
				return { count: chats.length, titles: chats.map((chat) => chat.title) }
			} finally {
				db.close()
			}
		})
		assert.equal(visible.count, 1, `the host should see one chat: ${JSON.stringify(visible)}`)
		assert.deepEqual(visible.titles, ['Is the host up?'])

		// 6. **The headline.** Start an answer, close the panel while it streams, and ask a fresh
		//    page afterwards: the answer has to be finished, because the document running it never
		//    stopped. A loop in the panel cannot pass this, which is why it is the test.
		await page.locator('.composer__input').fill('Say something long.')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => !!document.querySelector('.typing'))
		await page.close()

		const witness = await ctx.openExtra({ settings }, '/ui.html')
		const finished = await waitForSnapshot(
			witness,
			(snapshot) =>
				snapshot?.conversation?.messages?.length === 4 &&
				snapshot.conversation.messages.at(-1)?.status === 'complete',
			{ timeout: 20000 },
		)
		const answer = finished.conversation.messages.at(-1)
		assert.ok(
			JSON.stringify(answer).includes('nobody watching'),
			`the answer should have finished with no panel open: ${JSON.stringify(answer).slice(0, 400)}`,
		)

		// 7. A panel that comes back finds the host already up, attaches to it, and shows the
		//    transcript it did not produce. Attachment is per document, so this is a second one.
		const lines = []
		const reopened = await ctx.openExtra({ settings }, '/side-panel.html')
		reopened.on('console', (message) => lines.push(message.text()))
		await reopened.waitForSelector('.composer__input')
		for (let attempt = 0; attempt < 60; attempt += 1) {
			if (lines.some((line) => line.includes('run host: ready'))) break
			await new Promise((done) => setTimeout(done, 100))
		}
		// The transcript arrives with the host's first snapshot, which is a push after the
		// handshake — so the panel is usable before it is complete.

		assert.ok(
			lines.some((line) => line.includes('owns the run')),
			`the reopened panel did not attach: ${JSON.stringify(lines.filter((l) => l.includes('run host')))}`,
		)
		assert.equal(await countMessages(reopened), 2, 'the reopened panel should show the transcript')

		// 8. And no host is not a broken panel: with the harness gone, a reloaded panel runs the loop
		//    itself, exactly as the web build does. Nothing may be lost on the way — the chat and its
		//    transcript are in the database, not in the document that went away.
		await harness.close()
		const beforeReload = lines.length
		await reopened.reload()
		await reopened.waitForSelector('.composer__input')
		for (let attempt = 0; attempt < 40; attempt += 1) {
			if (lines.slice(beforeReload).some((line) => line.includes('run host: not running'))) break
			await new Promise((done) => setTimeout(done, 100))
		}
		const fallback = lines.slice(beforeReload)
		assert.ok(
			fallback.some((line) => line.includes('run host: not running')),
			`the panel should say there is no host: ${JSON.stringify(fallback)}`,
		)
		assert.ok(
			fallback.some((line) => line.includes('this document owns the loop')),
			'the fallback line should name who is running the loop now',
		)
		assert.equal(await countMessages(reopened), 2, 'the transcript should survive the host closing')

		const answers = await reopened.locator('.message--assistant').count()
		await reopened.locator('.composer__input').fill('Still works?')
		await reopened.locator('button[aria-label="Submit"]').click()
		await reopened.waitForFunction(
			(before) => document.querySelectorAll('.message--assistant').length > before,
			answers,
			{ timeout: 20000 },
		)
	} finally {
		await server.close()
	}
}

/**
 * Post a command on the run channel and resolve with the reply's value, or `null` when nobody
 * answered. Read from an ordinary page, which is the same transport the panel uses.
 */
function ask(page, command, timeout = 5000) {
	return page.evaluate(
		([sent, wait]) =>
			new Promise((resolve) => {
				const channel = new BroadcastChannel('local-browser-ai:run')
				const id = `e2e-${Math.random()}`
				const timer = setTimeout(() => {
					channel.close()
					resolve(null)
				}, wait)
				channel.onmessage = (event) => {
					const reply = event.data
					if (!reply || reply.id !== id) return
					clearTimeout(timer)
					channel.close()
					resolve(reply.ok ? reply.value : null)
				}
				channel.postMessage({ id, command: sent })
			}),
		[command, timeout],
	)
}

/**
 * Wait for a panel to show `want` answers, then return how many it shows.
 *
 * A snapshot is a push after the handshake, so an attached panel is interactive — a composer, a
 * title — before it carries a transcript. Polling is the honest shape here; a fixed sleep would
 * be a guess that passes on a fast machine.
 */
async function countMessages(page, want = 2, timeout = 10000) {
	const deadline = Date.now() + timeout
	while (Date.now() <= deadline) {
		const count = await page.locator('.message--assistant').count()
		if (count === want) return count
		await new Promise((resolve) => setTimeout(resolve, 100))
	}
	return page.locator('.message--assistant').count()
}

/** Ask the host for its snapshot until `done` accepts one, then return it. */
async function waitForSnapshot(page, done, { timeout = 10000 } = {}) {
	const deadline = Date.now() + timeout
	while (Date.now() <= deadline) {
		const snapshot = await ask(page, { type: 'hello' })
		if (snapshot && done(snapshot)) return snapshot
		await new Promise((resolve) => setTimeout(resolve, 150))
	}
	throw new Error('the host never reached the expected snapshot')
}
