import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '70-chat-shell'

/**
 * A chat created after boot has the directory the shell works in.
 *
 * The number a chat gets is also the name of its place in the tree, and that directory is the
 * shell's working directory. Boot reconciles the chats that were already stored, which says
 * nothing about one created a moment ago: without `ensureChatDirectory` in `newChat`, `ls -l .`
 * answered `No such file or directory`, and the model read that as "the directory is empty"
 * rather than "this chat has no directory". The first chat of a session was affected too, because
 * the reconcile ran before the pending chat had a number.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The chat holds its own log and its transcript.'],
		toolScript: (body) => (body.messages.some((message) => message.role === 'tool') ? 'text' : 'tool-call'),
		toolCall: { name: 'shell', arguments: JSON.stringify({ command: 'ls -l .' }) },
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				model: 'llama-3.2-3b-instruct',
				tools: { enabled: ['shell'], autoApprove: ['shell'], mcp: [] },
			}),
		})
		const { page } = ctx

		// A chat made after boot, which is the one that used to have no directory at all.
		await page.locator('button[aria-label="New chat"]').click()
		await page.waitForFunction(() => {
			const title = document.querySelector('.header__title')?.getAttribute('title') ?? ''
			return /^New chat · \d+$/.test(title)
		})

		await page.locator('.composer__input').fill('What is in your working directory?')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('The chat holds its own log'))

		const toolMessage = server.requests[1].messages.find((message) => message.role === 'tool')
		assert.ok(toolMessage, 'the shell result should be sent back to the model')
		const content =
			typeof toolMessage.content === 'string' ? toolMessage.content : JSON.stringify(toolMessage.content)

		// The listing is this chat's own directory: the two rendered files and the two directories
		// every chat projects. `-` for the directories' date is the renderer's own answer.
		assert.match(content, /history\.jsonl/)
		assert.match(content, /transcript\.md/)
		assert.match(content, /\bpages\b/)
		assert.match(content, /\bpastes\b/)
		assert.doesNotMatch(content, /No such file or directory/)
	} finally {
		await server.close()
	}
}
