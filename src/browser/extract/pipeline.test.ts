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
		navigation: [],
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
		expect(attachment.markdown).toBe(`# Fixture\n\n${appAria}`)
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
	 * A shop's product page is the case that broke: a narrower extractor picked one customer
	 * review out of a page that also held the title, the bullets, the spec table and a dozen
	 * other reviews, and that one review was all the model got. The captured page is in
	 * `dev/pages/`, and `npm run pages` replays it; this is the same decision in words.
	 */
	describe('the representation it keeps', () => {
		const words = (count: number, word = 'word'): string => Array.from({ length: count }, () => word).join(' ')
		const aria = `${'- button "Save" '.repeat(20)}`

		const choose = (overrides: Partial<RepresentationCandidates>) =>
			chooseRepresentation({ region: '', page: '', aria: '', pageText: words(1000), controls: 0, ...overrides })

		it('keeps the region when it explains the page', () => {
			const choice = choose({ region: words(700), page: words(1000) })
			expect(choice.representation).toBe('article')
			expect(choice.source).toBe('region')
			expect(choice.markdown).toBe(words(700))
		})

		it('falls back to the page when the region is a fragment', () => {
			const choice = choose({ region: words(50), page: words(900) })
			expect(choice.representation).toBe('text')
			expect(choice.source).toBe('page')
			expect(choice.markdown).toBe(words(900))
		})

		it('refuses a region that drops the page’s headings', () => {
			const page = `## One\n${words(300)}\n## Two\n${words(300)}\n## Three\n${words(300)}`
			// The region keeps the prose and none of the structure — a fragment by shape.
			const choice = choose({ region: words(900), page, pageText: words(1000) })
			expect(choice.markdown).not.toBe(words(900))
		})

		it('refuses a region too thin to be prose, so a shell keeps its skeleton', () => {
			// A dashboard: the main column *is* the page and holds 50 words around nine
			// buttons. Only the skeleton describes the controls.
			const choice = choose({ region: words(50), page: words(60), pageText: words(50), aria, controls: 9 })
			expect(choice.representation).toBe('app')
		})

		it('keeps a short region when the page has no shell to prefer', () => {
			// A 114-word article has no controls and no skeleton worth having; refusing it for
			// being short would turn a real article into the page's own text.
			const choice = choose({ region: words(114), page: words(120), pageText: words(120), controls: 0 })
			expect(choice.representation).toBe('article')
			expect(choice.source).toBe('region')
		})

		it('keeps a region that covers the whole page rather than falling through', () => {
			// The Wikipedia shape: a narrower candidate kept 238 of 291 words and lost the
			// infobox. A region that holds the page is simply the page.
			const choice = choose({ region: words(277), page: words(289), pageText: words(291) })
			expect(choice.markdown).toBe(words(277))
			expect(choice.source).toBe('region')
		})

		it('still prefers the skeleton when the page markup is thin, as in a shell', () => {
			// A dashboard: cleaned markup lost its forms and buttons, so only the skeleton
			// describes it — even though the skeleton is not most of the page either.
			const choice = choose({ region: words(50), page: words(100), aria, controls: 9 })
			expect(choice.representation).toBe('app')
			expect(choice.markdown).toBe(aria)
		})

		it('prefers the region over the skeleton when both qualify', () => {
			const shell = { pageText: words(400), page: '', aria, controls: 9 }
			expect(choose({ ...shell, region: words(200) }).representation).toBe('article')
			expect(choose(shell).representation).toBe('app')
		})
	})

	it('falls back to the page text when there is nothing else', () => {
		const attachment = processExtraction(result({ html: '', text: 'Short text only.' }))
		expect(attachment.representation).toBe('text')
		expect(attachment.markdown).toBe('# Fixture\n\nShort text only.')
	})

	it('keeps the extraction cap on the attachment', () => {
		const attachment = processExtraction(result({ html: articleHtml, truncated: true }))
		expect(attachment.truncated).toBe(true)
	})
})
