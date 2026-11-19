import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '62-chat-id'

/**
 * A chat is named by a number, and the number is what its directory is called.
 *
 * The id is the one identifier that reaches the prompt — the shell's echo names the working
 * directory in every result — so a uuid there is paid for on every command. Two chats in one
 * panel get two numbers, the title's tooltip is where the user reads the one on screen, and a
 * run in the first chat proves the directory really is `/var/chats/<number>`.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['You are in your own chat.'],
		toolScript: (body) => (body.messages.some((message) => message.role === 'tool') ? 'text' : 'tool-call'),
		toolCall: { name: 'shell', arguments: JSON.stringify({ command: 'pwd' }) },
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				model: 'llama-3.2-3b-instruct',
				tools: { enabled: ['shell'], autoApprove: ['shell'], mcp: [] },
			}),
		})
		const { page } = ctx
		const tooltip = () => page.locator('.header__title').getAttribute('title')

		// The panel's first chat is named before it paints, and the tooltip is where the
		// number is: the title itself is the prompt.
		const opening = await tooltip()
		assert.match(opening, /^New chat · \d+$/)
		const first = opening.split(' · ')[1]

		await page.locator('.composer__input').fill('Where am I?')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('You are in your own chat.'))

		// A titled chat keeps its number: hovering still answers "which chat is this".
		assert.equal(await tooltip(), `Where am I? · ${first}`)

		// The shell ran in the numbered directory, and `pwd` agrees with the echo.
		const toolMessage = server.requests[1].messages.find((message) => message.role === 'tool')
		assert.ok(toolMessage, 'the shell result should be sent back to the model')
		const content =
			typeof toolMessage.content === 'string' ? toolMessage.content : JSON.stringify(toolMessage.content)
		assert.match(content, new RegExp(`/var/chats/${first}\\$ pwd`))
		// The echo and the answer both name it: one per pipeline, and `pwd` repeats it.
		assert.equal(content.split(`/var/chats/${first}`).length - 1, 2)

		// A second chat is the next number, never the same one: the counter is the guard and
		// no header can hold a number twice.
		await page.locator('button[aria-label="New chat"]').click()
		await page.waitForFunction((previous) => {
			const title = document.querySelector('.header__title')?.getAttribute('title') ?? ''
			return title.startsWith('New chat · ') && !title.endsWith(` · ${previous}`)
		}, first)
		const second = (await tooltip()).split(' · ')[1]
		assert.match(second, /^\d+$/)
		assert.notEqual(second, first)
	} finally {
		await server.close()
	}
}
