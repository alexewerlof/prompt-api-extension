import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '48-code-highlight'

/**
 * Syntax highlighting is always on: the supported fences carry token colours and the
 * unsupported ones stay plain. Colours are `--code-*` variables, so the same token follows
 * the app's theme.
 */
export async function run(ctx) {
	const answer = [
		'```js',
		'const total = 42 // note',
		'```',
		'',
		'```python',
		'def total(a):',
		'    return a',
		'```',
		'',
		'```rust',
		'fn main() {}',
		'```',
		'',
	].join('\n')

	const server = await startFakeModelServer({ chunks: [answer] })
	try {
		await ctx.open({
			settings: localSettings(server.endpoint),
		})
		const { page } = ctx

		await page.locator('.composer__input').fill('Show me three snippets')
		await page.locator('button[aria-label="Submit"]').click()
		await page.waitForSelector('.message--assistant .message__footer')

		const markdown = page.locator('.message--assistant .markdown').first()
		const blocks = markdown.locator('[data-streamdown="code-block"]')
		await blocks.first().waitFor()
		assert.equal(await blocks.count(), 3, 'one block per fence')

		// The body paints the raw tokens first and swaps in the highlighted ones an effect
		// later, so wait for a colour instead of sampling the first frame.
		await page.waitForFunction(() =>
			[...document.querySelectorAll('[data-streamdown="code-block-body"] span')].some(
				(node) => node.style.getPropertyValue('--sdm-c') === 'var(--code-keyword)',
			),
		)

		/** The `--sdm-c` values of every token span inside one block. */
		const tokenColors = (index) =>
			blocks
				.nth(index)
				.locator('[data-streamdown="code-block-body"] span')
				.evaluateAll((nodes) => nodes.map((node) => node.style.getPropertyValue('--sdm-c')))

		const js = await tokenColors(0)
		assert.ok(js.includes('var(--code-keyword)'), `js keyword is coloured, got ${js.join(', ')}`)
		assert.ok(js.includes('var(--code-number)'), 'js number is coloured')
		assert.ok(js.includes('var(--code-comment)'), 'js comment is coloured')

		const python = await tokenColors(1)
		assert.ok(python.includes('var(--code-function)'), 'the python function name is coloured')

		const rust = await tokenColors(2)
		assert.ok(
			rust.every((color) => color === ''),
			`an unsupported language stays plain, got ${rust.join(', ')}`,
		)

		// The text is untouched by highlighting.
		const text = await blocks.nth(0).innerText()
		assert.match(text, /const total = 42 \/\/ note/)

		// One variable, two themes: the resolved colour follows `data-theme`.
		const keywordColor = () =>
			blocks
				.nth(0)
				.locator('[data-streamdown="code-block-body"] span')
				.evaluateAll((nodes) => {
					const keyword = nodes.find(
						(node) => node.style.getPropertyValue('--sdm-c') === 'var(--code-keyword)',
					)
					return keyword ? getComputedStyle(keyword).color : null
				})

		const light = await page.evaluate(async () => {
			document.documentElement.dataset.theme = 'light'
			await new Promise((resolve) => requestAnimationFrame(() => resolve()))
			return getComputedStyle(document.documentElement).getPropertyValue('--code-keyword').trim()
		})
		assert.ok(light, 'the palette is defined')
		const lightColor = await keywordColor()

		await page.evaluate(async () => {
			document.documentElement.dataset.theme = 'dark'
			await new Promise((resolve) => requestAnimationFrame(() => resolve()))
		})
		const darkColor = await keywordColor()

		assert.ok(lightColor && lightColor !== 'rgba(0, 0, 0, 0)', `a colour resolves in light, got ${lightColor}`)
		assert.ok(darkColor && darkColor !== lightColor, `the dark theme changes it, got ${darkColor} vs ${lightColor}`)
	} finally {
		await server.close()
	}
}
