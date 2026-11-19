import assert from 'node:assert/strict'
import { expandSteps, localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '53-shell-tool'

/**
 * The shell as the model uses it.
 *
 * One tool, one argument. The request carries the command list exactly once (it is a built
 * constant, not a per-turn fact), the result comes back with the echo line that names the
 * directory it ran in, and a pipeline narrows the output in the call itself.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['The last three entries are proc, tmp and var.'],
		toolScript: (body, index) =>
			index > 0 || body.messages.some((message) => message.role === 'tool') ? 'text' : 'tool-call',
		toolCall: { name: 'shell', arguments: JSON.stringify({ command: 'ls / | tail -n 3' }) },
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				model: 'llama-3.2-3b-instruct',
				// Only the shell, so the result is easy to identify.
				tools: { enabled: ['shell'], autoApprove: ['shell'], mcp: [] },
			}),
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('What is in the file tree?')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForFunction(() => document.body.innerText.includes('The last three entries'))
		await expandSteps(page)
		assert.match(await page.locator('.tool__name').textContent(), /Using the shell/)
		assert.equal(await page.locator('.tool[data-state="complete"]').count(), 1)

		// The tool definition the model was given: one argument, and the command list in the
		// description rather than in a second tool per command.
		const tools = server.requests[0].tools
		const shell = tools.find((entry) => entry.function?.name === 'shell')
		assert.ok(shell, 'the shell tool should be in the request')
		assert.match(shell.function.description, /ls \[-l\] \[path \.\.\.\]/)
		// The pipeline rule is stated once, and the old "no pipes" refusal is gone.
		assert.match(shell.function.description, /\| \(a pipe\)/)
		assert.match(shell.function.description, /reads the pipe above it/)
		assert.doesNotMatch(shell.function.description, /no pipes/)
		// The two commands that replaced the shipped docs, and the two a pipe reaches for.
		assert.match(shell.function.description, /mount/)
		assert.match(shell.function.description, /find \[path \.\.\.\] \[-name pattern\]/)
		assert.match(shell.function.description, /sort \[-n\] \[-r\] \[-u\]/)
		assert.match(shell.function.description, /uniq \[-c\]/)
		assert.deepEqual(Object.keys(shell.function.parameters.properties), ['command'])

		// The result: the echo names the working directory and the whole pipeline, and only the
		// last three entries came back — the pipe really ran.
		assert.equal(server.requests.length, 2)
		const toolMessage = server.requests[1].messages.find((message) => message.role === 'tool')
		assert.ok(toolMessage, 'the shell result should be sent back to the model')
		const content =
			typeof toolMessage.content === 'string' ? toolMessage.content : JSON.stringify(toolMessage.content)
		assert.match(content, /\$ ls \/ \| tail -n 3/)
		assert.match(content, /proc/)
		assert.match(content, /var/)
		assert.doesNotMatch(content, /\betc\b/)
		// The result is the shell's text, not an object: no JSON wrapper, and the command is
		// carried once — by the call and by the echo the shell printed.
		assert.doesNotMatch(content, /^\s*\{/)
		assert.doesNotMatch(content, /"command":/)
		assert.doesNotMatch(content, /"output":/)

		// Nothing about the working directory rode the system prompt: it is in the result, where
		// it costs nothing on the next turn.
		const system = JSON.stringify(server.requests[0].messages.filter((message) => message.role === 'system'))
		assert.doesNotMatch(system, /\/var\/chats/)
	} finally {
		await server.close()
	}
}
