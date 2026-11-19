import { Readability } from '@mozilla/readability'
import { splitIntoSections } from '../../core/markdown/sections'
import type { CapturedPage, PageRepresentation } from '../../core/types'
import { createId, now } from '../../core/util'
import type { InjectResult } from './inject/types'
import { htmlToMarkdown } from './markdown'

/** Below this, Readability's output is treated as a failure and we fall back. */
const MIN_ARTICLE_CHARS = 400
/** An accessibility skeleton shorter than this says nothing useful. */
const MIN_ARIA_CHARS = 200
/** Interactive elements before a page counts as an app surface rather than prose. */
const APP_CONTROLS = 5
/**
 * The share of the page's own words a Readability article has to explain before it is
 * believed. Below this the "article" is a fragment rather than the page: on a shop's
 * product page Readability picked one customer review and returned 112 words of a page
 * that showed 2,760, and that fragment was all the model ever saw.
 */
const MIN_ARTICLE_COVERAGE = 0.4
/** Under this many words a page is too small for coverage to mean anything. */
const MIN_COVERAGE_WORDS = 200
/** A page needs this many headings before losing them says anything about the article. */
const MIN_HEADINGS_TO_COMPARE = 3
/** The share of the page's headings an article has to keep to still be the page. */
const MIN_ARTICLE_HEADINGS = 0.5

function wordCount(text: string): number {
	return (text.match(/\S+/g) ?? []).length
}

/** The headings of a markdown document, lower-cased for comparison. */
function headingTexts(markdown: string): string[] {
	return [...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => (match[1] ?? '').trim().toLowerCase())
}

function readabilityMarkdown(html: string): { markdown: string; title: string; byline: string } | null {
	try {
		const document = new DOMParser().parseFromString(html, 'text/html')
		// Readability resolves relative URLs against `documentURI`.
		const parsed = new Readability(document, { charThreshold: 100 }).parse()
		if (!parsed?.content) return null
		const markdown = htmlToMarkdown(parsed.content)
		if (markdown.length < MIN_ARTICLE_CHARS) return null
		return {
			markdown,
			title: parsed.title?.trim() ?? '',
			byline: parsed.byline?.trim() ?? '',
		}
	} catch {
		return null
	}
}

function titleFromMarkdown(markdown: string): string {
	const match = /^#\s+(.+)$/m.exec(markdown)
	return match?.[1]?.trim() ?? ''
}

/** Which text a capture keeps, and which representation it came from. */
export interface RepresentationChoice {
	representation: PageRepresentation
	markdown: string
}

export interface RepresentationCandidates {
	/** Readability's article, or `''` when it found nothing usable. */
	article: string
	/** The whole page as cleaned markdown, forms and buttons already dropped. */
	page: string
	/** The accessibility skeleton of the same page. */
	aria: string
	/** The page's own text, which every candidate is measured against. */
	pageText: string
	/** Visible interactive elements, used to recognise a shell. */
	controls: number
}

/**
 * Pick the text a capture keeps.
 *
 * Readability is preferred because it strips navigation and keeps article structure, but
 * only while it accounts for a real share of the page: on a shop's product page it picked
 * one customer review and returned 112 words of a page that showed 2,760, and that
 * fragment was all the model ever saw. A fragment loses to the page's own cleaned
 * markdown, which keeps navigation crumbs but describes everything on it.
 *
 * The accessibility skeleton comes after that, for pages that really are shells — cleaned
 * markup drops forms and buttons, so a dashboard's markdown is thin while its skeleton is
 * complete. A page too short to measure keeps the old order: an article if there is one,
 * then the skeleton of an app-shaped page, then the markdown.
 *
 * Pure, and separate from the DOM work, because the choice is the part worth testing: what
 * Readability does with a given page is its own business and not a stable fixture.
 */
export function chooseRepresentation(candidates: RepresentationCandidates): RepresentationChoice {
	const pageWords = wordCount(candidates.pageText)
	const measurable = pageWords >= MIN_COVERAGE_WORDS
	const coversPage = (markdown: string): boolean =>
		!measurable || wordCount(markdown) / pageWords >= MIN_ARTICLE_COVERAGE
	const appShaped = candidates.aria.length >= MIN_ARIA_CHARS && candidates.controls >= APP_CONTROLS

	// An article that drops the page's headings is a fragment of it, whatever its share of
	// the words: a product page's review has plenty of prose and none of the structure.
	const pageHeadings = new Set(headingTexts(candidates.page))
	const keptHeadings = headingTexts(candidates.article).filter((text) => pageHeadings.has(text)).length
	const keepsStructure =
		pageHeadings.size < MIN_HEADINGS_TO_COMPARE || keptHeadings / pageHeadings.size >= MIN_ARTICLE_HEADINGS

	if (candidates.article && keepsStructure && coversPage(candidates.article)) {
		return { representation: 'article', markdown: candidates.article }
	}
	if (measurable && coversPage(candidates.page)) {
		return { representation: 'text', markdown: candidates.page }
	}
	if (appShaped) return { representation: 'app', markdown: candidates.aria }
	return { representation: 'text', markdown: candidates.page }
}

/**
 * Turn a raw in-page extraction into a captured page.
 *
 * `chooseRepresentation` decides which text is kept and why; this adds the identity of the
 * page — its URL, title and the outline the model reads it by. The result has no handle and
 * no prompt block: both are assigned when the user adds it to a chat, because they depend
 * on what the conversation already holds.
 */
export function processExtraction(result: InjectResult): CapturedPage {
	const article = readabilityMarkdown(result.html)
	const choice = chooseRepresentation({
		article: article?.markdown ?? '',
		page: htmlToMarkdown(result.html),
		aria: (result.aria ?? '').trim(),
		pageText: result.text,
		controls: result.controls ?? 0,
	})

	let markdown = choice.markdown
	let representation = choice.representation
	let title = result.title || article?.title || ''

	if (markdown.length < MIN_ARTICLE_CHARS && result.text.length > markdown.length) {
		markdown = result.text
		representation = 'text'
	}

	if (!title) title = titleFromMarkdown(markdown) || new URL(result.url).hostname

	const { outline, chunks } = splitIntoSections(markdown)

	return {
		id: createId('page'),
		url: result.url,
		title,
		faviconUrl: result.faviconUrl || undefined,
		lang: result.lang || undefined,
		markdown,
		representation,
		outline,
		chunks,
		capturedAt: now(),
		truncated: result.truncated,
		totalChars: markdown.length,
	}
}
