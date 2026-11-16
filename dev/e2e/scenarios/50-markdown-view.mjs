import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '50-markdown-view'

/**
 * Converting a page to markdown: the same pipeline the chat runs, shown as a document.
 *
 * The rendered view is the default and draws with the extension's own theme, the raw view
 * is the exact markdown the model would receive, and either one can be copied or printed.
 * A page the extension cannot read says so instead of opening an empty document.
 */

const markdownTab = {
	id: 42,
	url: 'https://example.com/basil',
	title: 'Guide to growing basil',
}

/** Enough prose for Readability to win, so the representation is `article`. */
function repeat(sentence, times) {
	return Array.from({ length: times }, () => sentence).join('')
}

const articleHtml = [
	'<html><body><article>',
	'<h1>Guide to growing basil</h1>',
	'<p>' + repeat('Basil needs six hours of direct sun and a warm windowsill. ', 3) + '</p>',
	'<p>' +
		repeat('Water when the top centimetre of soil feels dry to the touch. ', 3) +
		'<a href="https://example.com/watering">Watering guide</a></p>',
	'<h2>Watering</h2>',
	'<p>' + repeat('Never let the pot stand in water, because basil roots rot quickly. ', 3) + '</p>',
	'</article></body></html>',
].join('')

const extraction = {
	url: markdownTab.url,
	baseUrl: markdownTab.url,
	canonicalUrl: markdownTab.url,
	title: markdownTab.title,
	description: 'How to keep a basil plant alive',
	lang: 'en',
	faviconUrl: '',
	byline: '',
	publishedTime: '',
	selection: '',
	truncated: false,
	aria: '',
	controls: 0,
	text: 'Basil needs sun and water.',
	html: articleHtml,
}

export async function run(ctx) {
	const { page } = ctx
	await ctx.openPage(
		{ settings: localSettings('http://localhost:1/v1'), tab: markdownTab, extraction },
		'/markdown-view.html?tab=42',
	)
	await page.waitForSelector('.markdown')

	// The tab is a document, so it is named after the page it shows.
	await page.waitForFunction(() => document.title.startsWith('Guide to growing basil'))

	// Rendered is the default, and it renders the article the extractor chose.
	const rendered = page.locator('.markdown')
	assert.match(await rendered.innerText(), /Guide to growing basil/)
	assert.match(await rendered.innerText(), /Never let the pot stand in water/)
	assert.equal(await rendered.locator('[data-streamdown^="heading"]').first().isVisible(), true)
	assert.equal(await page.getByRole('button', { name: 'Rendered' }).getAttribute('aria-pressed'), 'true')
	assert.equal(await page.getByRole('button', { name: 'Raw' }).getAttribute('aria-pressed'), 'false')
	assert.match(await page.locator('.markdown-view__summary').textContent(), /article/)

	// A text-heavy page gets a reading measure: on a wide window the column stops and is
	// centred in what is left, instead of stretching a line across the whole screen.
	await page.setViewportSize({ width: 1400, height: 900 })
	const layout = await page.evaluate(() => {
		const content = document.querySelector('.markdown-view__content')
		const box = content.getBoundingClientRect()
		return {
			width: box.width,
			measure: Number.parseFloat(getComputedStyle(content).maxWidth),
			left: box.left,
			right: window.innerWidth - box.right,
		}
	})
	assert.ok(layout.measure < 900, `the measure should be a reading width, was ${layout.measure}px`)
	assert.ok(layout.width <= layout.measure + 1, `the column overflowed its measure: ${layout.width}px`)
	assert.ok(Math.abs(layout.left - layout.right) < 4, 'the column should be centred')

	// A link opens a tab instead of taking the viewer away from the capture.
	await page.evaluate(() => {
		window.open = () => {
			window.__lbaiWindowOpen = (window.__lbaiWindowOpen ?? 0) + 1
			return null
		}
	})
	const viewerUrl = page.url()
	await page.getByRole('link', { name: 'Watering guide' }).click()
	await page.waitForFunction(() => window.__LB_AI_TEST__.opened.some((url) => url === 'https://example.com/watering'))
	assert.equal(page.url(), viewerUrl, 'following a link must not navigate the viewer away')
	assert.equal(await page.evaluate(() => window.__lbaiWindowOpen ?? 0), 0)

	// Raw is the markdown itself — the same text the model would be given.
	await page.getByRole('button', { name: 'Raw' }).click()
	await page.waitForSelector('.markdown-view__raw')
	assert.equal(await page.locator('.markdown').count(), 0)
	const markdown = await page.locator('.markdown-view__raw code').textContent()
	assert.match(markdown, /## Watering/)
	assert.match(markdown, /\[Watering guide\]\(https:\/\/example\.com\/watering\)/)

	// Copy hands over the raw markdown, whichever view is on screen.
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: async (text) => {
					window.__lbaiCopied = text
				},
			},
		})
	})
	await page.getByRole('button', { name: 'Copy Markdown' }).click()
	await page.waitForFunction(() => document.body.innerText.includes('Copied'))
	assert.equal(await page.evaluate(() => window.__lbaiCopied), markdown)

	// Print is the browser's own dialog; the viewer only has to ask for it.
	await page.evaluate(() => {
		window.__lbaiPrints = 0
		window.print = () => {
			window.__lbaiPrints += 1
		}
	})
	await page.getByRole('button', { name: 'Print' }).click()
	assert.equal(await page.evaluate(() => window.__lbaiPrints), 1)

	// On paper the bar is not printed, and the page names its own source instead.
	await page.emulateMedia({ media: 'print' })
	assert.equal(await page.locator('.markdown-view__bar').isVisible(), false)
	assert.equal(await page.locator('.markdown-view__print-head').isVisible(), true)
	assert.match(await page.locator('.markdown-view__print-head').textContent(), /https:\/\/example\.com\/basil/)
	await page.emulateMedia({ media: 'screen' })
	assert.equal(await page.locator('.markdown-view__bar').isVisible(), true)

	// The theme is the extension's: changing it in Settings changes this page too.
	await page.evaluate(() => {
		const current = window.__LB_AI_TEST__.currentSettings()
		window.__LB_AI_TEST__.setSettings({
			...current,
			ui: { ...current.ui, theme: 'dark' },
		})
	})
	await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
	assert.equal(
		await page.evaluate(() => getComputedStyle(document.querySelector('.markdown-view')).backgroundColor),
		'rgb(31, 31, 31)',
	)

	// A page the extension cannot read explains itself instead of opening an empty document.
	await ctx.openPage({ tab: markdownTab, extraction, denyExtraction: true }, '/markdown-view.html?tab=42')
	await page.waitForSelector('.markdown-view__status--error')
	assert.match(await page.locator('.markdown-view__status-title').textContent(), /could not be converted/)
	assert.equal(await page.getByRole('button', { name: 'Convert again' }).isVisible(), true)
	assert.equal(await page.locator('.markdown').count(), 0)

	// A capture cut short by the extraction limit says so: Copy hands over a partial document.
	await ctx.openPage(
		{ tab: markdownTab, extraction: { ...extraction, truncated: true } },
		'/markdown-view.html?tab=42',
	)
	await page.waitForSelector('.markdown-view__notice')
	assert.match(await page.locator('.markdown-view__notice').textContent(), /cut short/)

	// A URL that names no tab is a broken entry point, and says so.
	await ctx.openPage({ tab: markdownTab, extraction }, '/markdown-view.html')
	await page.waitForSelector('.markdown-view__status--error')
	assert.match(await page.locator('.markdown-view__status-title').textContent(), /opened without a page to convert/)
	assert.equal(await page.getByRole('button', { name: 'Convert again' }).count(), 0)
}
