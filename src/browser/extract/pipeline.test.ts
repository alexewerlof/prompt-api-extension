// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { InjectResult } from './inject/types'
import { chooseRepresentation, processExtraction, type RepresentationCandidates } from './pipeline'

function result(overrides: Partial<InjectResult> = {}): InjectResult {
	return {
		url: 'https://example.com/docs/page',
		baseUrl: 'https://example.com/docs/page',
		canonicalUrl: '',
		title: 'Fixture',
		description: '',
		lang: 'en',
		faviconUrl: '',
		byline: '',
		publishedTime: '',
		html: '',
		text: '',
		aria: '',
		controls: 0,
		selection: '',
		truncated: false,
		...overrides,
	}
}

const articleHtml = `
	<article>
		<h1>Pricing</h1>
		${'<p>The Starter plan costs 10 EUR per month and includes one seat. </p>'.repeat(10)}
		<h2>Teams</h2>
		${'<p>The Teams plan adds shared workspaces and audit logs for every seat. </p>'.repeat(10)}
	</article>
`

const appAria = [
	'## Workspace settings',
	'- button "Save changes"',
	'- textbox "Workspace name"',
	'- checkbox "Audit logging" [checked]',
	'- link "Billing" → /billing',
	'- list "Members"',
	'  - Ada Lovelace',
	'  - Grace Hopper',
	'- button "Invite member"',
].join('\n')

describe('processExtraction', () => {
	it('prefers the readable article', () => {
		const attachment = processExtraction(result({ html: articleHtml, aria: appAria, controls: 9 }))
		expect(attachment.representation).toBe('article')
		expect(attachment.markdown).toContain('Starter plan costs 10 EUR')
		expect(attachment.outline.length).toBeGreaterThan(0)
	})

	it('uses the accessibility view for app-shaped pages', () => {
		const attachment = processExtraction(
			result({ html: '<div><main><button>Save</button></main></div>', aria: appAria, controls: 9 }),
		)
		expect(attachment.representation).toBe('app')
		expect(attachment.markdown).toBe(appAria)
	})

	it('does not use the accessibility view for prose pages with few controls', () => {
		const html = `<div>${'<p>A plain paragraph without any heading at all. </p>'.repeat(20)}</div>`
		const attachment = processExtraction(result({ html, aria: appAria, controls: 1 }))
		expect(attachment.representation).not.toBe('app')
		expect(attachment.markdown).toContain('A plain paragraph without any heading')
	})

	it('sections the accessibility view by its headings', () => {
		const attachment = processExtraction(result({ html: '<div></div>', aria: appAria, controls: 9 }))
		expect(attachment.outline.map((entry) => entry.text)).toContain('Workspace settings')
		expect(attachment.chunks.some((chunk) => chunk.text.includes('Audit logging'))).toBe(true)
	})

	/**
	 * A shop's product page is the case that broke: Readability picked one customer review
	 * out of a page that also held the title, the bullets, the spec table and a dozen other
	 * reviews, and that one review was all the model got. The captured page is in
	 * `dev/pages/`, and `npm run pages` replays it; this is the same decision in words.
	 */
	describe('the representation it keeps', () => {
		const words = (count: number, word = 'word'): string => Array.from({ length: count }, () => word).join(' ')
		const aria = `${'- button "Save" '.repeat(20)}`

		const choose = (overrides: Partial<RepresentationCandidates>) =>
			chooseRepresentation({
				article: '',
				page: '',
				aria: '',
				pageText: words(1000),
				controls: 0,
				...overrides,
			})

		it('keeps a Readability article that explains most of the page', () => {
			const choice = choose({ article: words(800), page: words(1000) })
			expect(choice.representation).toBe('article')
			expect(choice.markdown).toBe(words(800))
		})

		it('drops an article that explains only a sliver of the page', () => {
			// The Amazon shape: 112 words of article against 2,760 words of page.
			const choice = choose({ article: words(100), page: words(900), aria, controls: 9 })
			expect(choice.representation).toBe('text')
			expect(choice.markdown).toBe(words(900))
		})

		it('still prefers the skeleton when the page markup is thin, as in a shell', () => {
			// A dashboard: cleaned markup lost its forms and buttons, so only the skeleton
			// describes it — even though the skeleton is not most of the page either.
			const choice = choose({ article: words(50), page: words(100), aria, controls: 9 })
			expect(choice.representation).toBe('app')
			expect(choice.markdown).toBe(aria)
		})

		it('keeps the old order on a page too short to measure', () => {
			const shortPage = { pageText: words(40), aria, controls: 9 }
			expect(choose({ ...shortPage, article: words(30) }).representation).toBe('article')
			expect(choose(shortPage).representation).toBe('app')
		})
	})

	it('falls back to the page text when there is nothing else', () => {
		const attachment = processExtraction(result({ html: '', text: 'Short text only.' }))
		expect(attachment.representation).toBe('text')
		expect(attachment.markdown).toBe('Short text only.')
	})

	it('keeps the extraction cap on the attachment', () => {
		const attachment = processExtraction(result({ html: articleHtml, truncated: true }))
		expect(attachment.truncated).toBe(true)
	})
})
