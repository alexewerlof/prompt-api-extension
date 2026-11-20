/**
 * The extraction itself: one function that `chrome.scripting.executeScript({ func })`
 * serializes and runs inside the tab.
 *
 * It has to survive `Function.prototype.toString()`, so it cannot call anything from module
 * scope — `scripts/extract-source.js` bundles this folder into a single self-contained
 * function at build time, and the modules below are the parts it is built from. Which is
 * also why every one of them takes what it needs as an argument instead of closing over it.
 *
 * Read `AGENTS.md` in this folder before adding a module here.
 */
import { buildAccessibilitySkeleton, countControls } from './accessibility'
import { cleanMarkup } from './clean-markup'
import { createDropRecorder } from './dropped'
import { readMetadata } from './metadata'
import { collectNavigation } from './navigation'
import type { InjectRequest, InjectResult } from './types'

/** Hard cap on the page's own text, which is a fallback representation, not the payload. */
export const MAX_TEXT_CHARS = 60_000
/** Hard cap on the cleaned markup, to protect the message channel. */
export const MAX_HTML_CHARS = 1_500_000

/**
 * Read the page in the tab.
 *
 * `selection` returns metadata only: a quote that arrives with its title and address is
 * enough for the chat to place it, and the page's markup is not what the user pointed at.
 *
 * Everything is inside a `try`: this runs in a page nobody controls, and a throw would
 * surface as an injection failure rather than as a page that could not be read.
 */
export function extractPageInPageContext(request: InjectRequest): InjectResult {
	const recorder = createDropRecorder(request.debug === true)
	const result: InjectResult = {
		url: '',
		baseUrl: '',
		canonicalUrl: '',
		title: '',
		description: '',
		lang: '',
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
	}

	try {
		const metadata = readMetadata(document)
		if (request.mode === 'selection') return { ...result, ...metadata }

		const body = document.body
		if (!body) return { ...result, ...metadata, error: 'The page has no body element.' }

		const { html, truncated } = cleanMarkup(body, {
			baseUrl: metadata.baseUrl,
			maxHtmlChars: request.maxHtmlChars ?? MAX_HTML_CHARS,
			record: recorder.record,
		})
		const aria = buildAccessibilitySkeleton(body, {
			baseUrl: metadata.baseUrl,
			record: recorder.record,
		})

		return {
			...result,
			...metadata,
			html,
			text: (body.innerText ?? '').slice(0, MAX_TEXT_CHARS),
			aria,
			navigation: collectNavigation(body, { baseUrl: metadata.baseUrl, selfUrl: metadata.url }),
			controls: countControls(document),
			truncated,
			...(request.debug === true ? { debug: recorder.entries() } : {}),
		}
	} catch (error) {
		return {
			...result,
			url: document.location?.href ?? '',
			title: document.title,
			lang: document.documentElement.lang || '',
			error: error instanceof Error ? error.message : String(error),
		}
	}
}
