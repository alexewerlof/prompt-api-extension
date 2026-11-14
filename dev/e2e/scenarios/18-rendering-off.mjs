import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '18-rendering-off'

/**
 * Math off: `$$…$$` stays literal and no KaTeX is fetched, while raw HTML in the answer is
 * shown as text instead of being parsed.
 *
 * Code highlighting has no switch any more, so it is asserted here as the control: turning
 * math off must not take the highlighter with it.
 */
export async function run(ctx) {
	const server = await startFakeModelServer({
		chunks: ['<script>alert(1)</script>\n\nMath: $$E = mc^2$$\n\n```js\nconst answer = 42\n```\n'],
	})
	try {
		await ctx.open({
			settings: localSettings(server.endpoint, {
				rendering: { math: false },
			}),
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('Show me everything')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForSelector('.message--assistant .message__footer')

		const markdown = page.locator('.message--assistant .markdown').first()
		const text = await markdown.innerText()

		assert.equal(await markdown.locator('script').count(), 0, 'raw HTML is never parsed')
		assert.match(text, /<script>alert\(1\)<\/script>/, 'raw HTML is shown as text')
		assert.match(text, /\$\$E = mc\^2\$\$/, 'math is left alone when the plugin is off')
		assert.equal(await markdown.locator('.katex').count(), 0)

		// The fence still renders as a code block, and it is coloured: highlighting is not a
		// setting, so switching math off must not switch it off too. The body paints the raw
		// tokens first and swaps in the highlighted ones an effect later, so wait for the
		// colour instead of sampling the first frame.
		await page.waitForSelector('.message--assistant [data-streamdown="code-block"]')
		assert.match(text, /const answer = 42/)
		await page.waitForFunction(() =>
			[...document.querySelectorAll('[data-streamdown="code-block-body"] span')].some(
				(node) => node.style.getPropertyValue('--sdm-c') === 'var(--code-keyword)',
			),
		)
		const tokenColors = await markdown
			.locator('[data-streamdown="code-block-body"] span')
			.evaluateAll((nodes) => nodes.map((node) => node.style.getPropertyValue('--sdm-c')))
		assert.ok(
			tokenColors.includes('var(--code-keyword)'),
			`code stays highlighted with math off, got ${tokenColors.join(', ')}`,
		)
	} finally {
		await server.close()
	}
}
