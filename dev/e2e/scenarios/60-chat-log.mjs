import assert from 'node:assert/strict'
import { localSettings, waitForRequests } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '60-chat-log'

/**
 * A chat is an append-only log, and the transcript is a fold of it.
 *
 * The lines are what a reader of `history.jsonl` gets: the system prompt that was actually sent
 * (it exists nowhere else), each finished part of the answer, each tool call and its result, and
 * the line that closed the turn. Nothing rewrites an earlier line, which is why reloading the
 * panel rebuilds the same transcript.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The price is 25 EUR per seat.'],
		toolScript: (body) => (body.messages.some((message) => message.role === 'tool') ? 'text' : 'tool-call'),
		// No page is added here, so the call reads the one markdown file every chat projects from the
		// log itself — which is also what makes the result a real one rather than a missing file.
		toolCall: {
			name: 'shell',
			arguments: JSON.stringify({ command: 'cat transcript.md' }),
		},
	})
	try {
		await ctx.open({ settings: localSettings(server.endpoint, { model: 'llama-3.2-3b-instruct' }) })
		const { page } = ctx
		await page.locator('.composer__input').fill('What does the Teams plan cost?')
		await page.locator('button[aria-label="Submit"]').click()
		await waitForRequests(server, 2)

		/** The log, as stored: one row per line, ordered by `seq`. */
		const readLog = () =>
			page.evaluate(async () => {
				const name = window.__LB_AI_TEST__.dbName
				const db = await new Promise((resolve, reject) => {
					const request = indexedDB.open(name)
					request.onsuccess = () => resolve(request.result)
					request.onerror = () => reject(request.error)
				})
				const rows = await new Promise((resolve, reject) => {
					const request = db.transaction('events', 'readonly').objectStore('events').getAll()
					request.onsuccess = () => resolve(request.result)
					request.onerror = () => reject(request.error)
				})
				db.close()
				return rows.sort((a, b) => a.seq - b.seq).map((row) => ({ seq: row.seq, event: row.event }))
			})

		// The turn is written when it ends; poll rather than assume the order of two async writes.
		let log = await readLog()
		for (let attempt = 0; attempt < 40 && !log.some((row) => row.event.type === 'turn.finished'); attempt += 1) {
			await new Promise((resolve) => setTimeout(resolve, 50))
			log = await readLog()
		}

		const types = log.map((row) => row.event.type)
		assert.equal(types[0], 'chat.created', 'the log opens with the chat')
		assert.ok(types.includes('turn.started'), 'the user turn is a line')
		assert.ok(types.includes('request.sent'), 'so is the request the model received')
		assert.ok(types.includes('tool.call'), 'and the tool call')
		assert.ok(types.includes('tool.result'), 'and its result')
		assert.ok(types.includes('part.appended'), 'and the answer, part by part')
		assert.equal(types.at(-1), 'turn.finished', 'the turn closes the log')

		// `seq` is dense and ordered: an append-only log, not a set of rows.
		assert.deepEqual(
			log.map((row) => row.seq),
			log.map((_, index) => index + 1),
		)

		const request = log.find((row) => row.event.type === 'request.sent').event
		assert.match(request.system, /Local Browser AI/, 'the system prompt that was sent is recorded')
		// The agent is a line of its own, and a chat that never chose one names the default: the
		// answer and the prompt were both one agent's.
		assert.equal(log.find((row) => row.event.type === 'chat.agent')?.event.agent, 'ask')
		assert.ok(request.tools.includes('shell'), 'so is the tool set offered with it')
		// A run, not a step: the tool turn below made two model calls and this line is written once.
		assert.equal('step' in request, false, 'the request is per run, so it carries no step number')

		// The chat remembers the model that answered it, so history can name it and a reopen
		// continues with the same one rather than with whatever the default is by then.
		const model = log.find((row) => row.event.type === 'chat.model')?.event
		assert.equal(model?.model.modelId, 'llama-3.2-3b-instruct', 'the model in use is a line of its own')

		const call = log.find((row) => row.event.type === 'tool.call').event
		const result = log.find((row) => row.event.type === 'tool.result').event
		assert.equal(call.toolName, 'shell', 'the call names the tool')
		assert.equal(result.toolCallId, call.toolCallId, 'the result answers the call it belongs to')
		assert.equal(result.state, 'complete')

		// Each step records its own call. A running total would make the second step's input the
		// sum of both prompts, which is not what any single request cost.
		const steps = log.filter((row) => row.event.type === 'step.finished').map((row) => row.event)
		assert.equal(steps.length, 2, 'a tool turn makes two model calls')
		assert.deepEqual(
			steps.map((row) => row.step),
			[1, 2],
			'the calls are numbered in the order they ran',
		)
		const total = log.find((row) => row.event.type === 'turn.finished').event.usage
		assert.ok(
			steps[1].usage.inputTokens < total.inputTokens,
			'a step holds that call’s usage, while the turn holds the total',
		)

		const answer = log.filter((row) => row.event.type === 'part.appended').map((row) => row.event.part.text)
		assert.ok(
			answer.some((text) => text.includes('25 EUR')),
			'the answer is stored as the text the model produced',
		)

		// A reload folds the same lines into the same transcript, with no second copy anywhere.
		await page.reload()
		await page.waitForSelector('.message--assistant >> text=25 EUR', { timeout: 15000 })
	} finally {
		await server.close()
	}
}
