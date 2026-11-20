import { splitIntoSections } from '../../core/markdown/sections'
import { withTitle } from '../../core/markdown/title'
import type { CapturedPage, PageRepresentation } from '../../core/types'
import { createId, now } from '../../core/util'
import type { InjectResult, NavLink } from './inject/types'
import { htmlToMarkdown } from './markdown'
import { MIN_REGION_WORDS, chooseRegion } from './region'

/** Below this the kept markdown is treated as a failure, and the page's own text is used. */
const MIN_MARKDOWN_CHARS = 400
/** An accessibility skeleton shorter than this says nothing useful. */
const MIN_ARIA_CHARS = 200
/** Interactive elements before a page counts as an app surface rather than prose. */
const APP_CONTROLS = 5
/**
 * The share of the page's own words a region has to explain before it is believed. Below
 * this the region is a fragment rather than the page: a shop's product page once produced a
 * candidate of 112 words out of 2,760, and that fragment was all the model ever saw.
 */
const MIN_COVERAGE = 0.4
/** Under this many words a page is too small for coverage to mean anything. */
const MIN_COVERAGE_WORDS = 200
/** A page needs this many headings before losing them says anything about the region. */
const MIN_HEADINGS_TO_COMPARE = 3
/** The share of the page's headings a region has to keep to still be the page. */
const MIN_HEADINGS_KEPT = 0.5
/**
 * A menu is a handle to other pages, not a payload. Past this the list is a directory, and
 * the model can still reach the rest by opening the file and reading its tail.
 */
const MAX_NAV_CHARS = 2400

function wordCount(text: string): number {
	return (text.match(/\S+/g) ?? []).length
}

/** The headings of a markdown document, lower-cased for comparison. */
function headingTexts(markdown: string): string[] {
	return [...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => (match[1] ?? '').trim().toLowerCase())
}

function titleFromMarkdown(markdown: string): string {
	const match = /^#\s+(.+)$/m.exec(markdown)
	return match?.[1]?.trim() ?? ''
}

/**
 * The page's menus as one section at the end of the document.
 *
 * One heading, not one per menu, because the block's outline is what a model reads first:
 * forty menu groups would spend its whole budget on headings, while one section keeps the
 * outline to a single line — `## Site navigation — ~180 tok` — and `toc -s "## Site
 * navigation"` is how the model asks for the links.
 *
 * It goes last because it is an appendix. `cat` prints as much as fits before saying it was
 * cut, so menus at the end mean a long page loses its menu rather than its answer, and a
 * model reading from the top meets the page before sixty links. Discovery does not suffer
 * from the position: `toc` prints every heading in one call.
 */
function renderNavigation(links: NavLink[]): string {
	if (links.length === 0) return ''
	const lines = [
		'## Site navigation',
		'',
		'Links this page offers to other pages. This is navigation, not content: open one by adding its address to a `read_page` call.',
		'',
	]
	let used = lines.join('\n').length
	let shown = 0
	for (const link of links) {
		const line = `- [${link.title}](${link.url})`
		if (used + line.length > MAX_NAV_CHARS) break
		lines.push(line)
		used += line.length + 1
		shown += 1
	}
	const hidden = links.length - shown
	if (hidden > 0) lines.push('', `…and ${formatCount(hidden)} more links on this page.`)
	return lines.join('\n')
}

/** Thousands separators, so a count of links reads as a count. */
function formatCount(value: number): string {
	return value.toLocaleString('en-US')
}

/** Which text a capture keeps, and which candidate it came from. */
export interface RepresentationChoice {
	representation: PageRepresentation
	/** The candidate that won. `article` is a region, so the badge alone cannot say which one produced it. */
	source: 'region' | 'page' | 'aria'
	markdown: string
}

export interface RepresentationCandidates {
	/** Our choice of the page's content region, or `''` when nothing earned it. */
	region: string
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
 * The region comes first because it is the one candidate we own and measure: it is scored on
 * facts that survive cleaning, and `npm run pages` prints it beside the others so a page it
 * reads badly becomes a fixture. It is also the candidate that keeps what a page is *for* —
 * on a Wikipedia article a narrower extractor kept 238 of 291 words and lost the infobox,
 * while the region kept it.
 *
 * The whole page follows, because a region can be refused: a block that is mostly links is an
 * index rather than prose, and one that keeps none of the page's headings is a fragment of it.
 * The page's own cleaned markdown then describes everything, at the cost of some navigation
 * crumbs.
 *
 * The accessibility skeleton comes after that, for pages that really are shells — cleaned
 * markup drops forms and buttons, so a dashboard's markdown is thin while its skeleton is
 * complete. A page too short to measure keeps the old order: a region if there is one, then
 * the skeleton of an app-shaped page, then the markdown.
 *
 * "The region is essentially the whole page" is deliberately **not** a reason to skip it.
 * That was tried and reverted: comparing the region with the page hid the case where the
 * region is right and a narrower candidate is partial, and a Wikipedia article lost its
 * infobox to it. A region that holds the page is simply the page, and using it costs nothing
 * — `cleanMarkup` has already removed the chrome both would have carried.
 *
 * Pure, and separate from the DOM work, because the choice is the part worth testing: what a
 * scorer does with a given page is its own business and not a stable fixture.
 */
export function chooseRepresentation(candidates: RepresentationCandidates): RepresentationChoice {
	const pageWords = wordCount(candidates.pageText)
	const measurable = pageWords >= MIN_COVERAGE_WORDS
	const coversPage = (markdown: string): boolean => !measurable || wordCount(markdown) / pageWords >= MIN_COVERAGE
	const appShaped = candidates.aria.length >= MIN_ARIA_CHARS && candidates.controls >= APP_CONTROLS

	// A candidate that drops the page's headings is a fragment of it, whatever its share of
	// the words: a product page's review has plenty of prose and none of the structure.
	const pageHeadings = new Set(headingTexts(candidates.page))
	const keepsStructure = (markdown: string): boolean => {
		if (pageHeadings.size < MIN_HEADINGS_TO_COMPARE) return true
		const kept = headingTexts(markdown).filter((text) => pageHeadings.has(text)).length
		return kept / pageHeadings.size >= MIN_HEADINGS_KEPT
	}

	// A region has to be a block of prose, not merely the element the page put its controls
	// in: on a dashboard the main column *is* the page, and it holds 50 words around nine
	// buttons — the skeleton is the only candidate that describes that. The floor therefore
	// applies only to a page that *has* a skeleton to protect; on any other page a short
	// region is simply a short page, and refusing it would lose an article of 100 words.
	const proseEnough = !appShaped || wordCount(candidates.region) >= MIN_REGION_WORDS
	if (candidates.region && proseEnough && keepsStructure(candidates.region) && coversPage(candidates.region)) {
		return { representation: 'article', source: 'region', markdown: candidates.region }
	}
	if (measurable && coversPage(candidates.page)) {
		return { representation: 'text', source: 'page', markdown: candidates.page }
	}
	if (appShaped) return { representation: 'app', source: 'aria', markdown: candidates.aria }
	return { representation: 'text', source: 'page', markdown: candidates.page }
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
	const region = chooseRegion(result.html)
	const choice = chooseRepresentation({
		region: region?.markdown ?? '',
		page: htmlToMarkdown(result.html),
		aria: (result.aria ?? '').trim(),
		pageText: result.text,
		controls: result.controls ?? 0,
	})

	let markdown = choice.markdown
	let representation = choice.representation
	let title = result.title

	if (markdown.length < MIN_MARKDOWN_CHARS && result.text.length > markdown.length) {
		markdown = result.text
		representation = 'text'
	}

	if (!title) title = titleFromMarkdown(markdown) || new URL(result.url).hostname

	// The title heads the document as well as naming it. An extractor that folds a page's
	// `<h1>` into its own title hands back a body starting at `##`, a title block beside the
	// prose is never in the region, and the plain-text fallback may not open with the heading
	// at all — so this is the one place the title comes back, and `toc`, the outline and
	// `toc -s "# …"` all read the document, not the record.
	markdown = withTitle(markdown, title)

	// The menus are an appendix to the document, never a candidate for it: a sidebar of links
	// must not be able to win the region score, so it arrives with the extraction rather than
	// inside `html`, and it is appended after the title so its heading sits at the end.
	const navigation = renderNavigation(result.navigation ?? [])
	if (navigation) markdown = `${markdown}\n\n${navigation}`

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

/** One candidate, as `npm run pages` prints it. */
export interface CandidateRow {
	name: PageRepresentation | 'region'
	words: number
	headings: number
	links: number
	/** Set for the region only: where it was, so a bad choice can be found in the DOM. */
	selector?: string
	/** Whether `chooseRepresentation` kept this candidate. */
	chosen: boolean
}

/**
 * Every candidate a capture could keep, with the three numbers the choice turns on.
 *
 * Exported for `dev/pages/report.mjs`: the report must compare exactly what the pipeline
 * compared, or it is a second opinion about a decision it does not make. `chosen` comes from
 * the same call the pipeline makes, because the region and the page can end up with the same
 * badge.
 */
export function representationTable(result: InjectResult): CandidateRow[] {
	const region = chooseRegion(result.html)
	const page = htmlToMarkdown(result.html)
	const aria = (result.aria ?? '').trim()
	const choice = chooseRepresentation({
		region: region?.markdown ?? '',
		page,
		aria,
		pageText: result.text,
		controls: result.controls ?? 0,
	})

	const row = (
		name: CandidateRow['name'],
		markdown: string,
		source: RepresentationChoice['source'],
		selector?: string,
	): CandidateRow => ({
		name,
		words: wordCount(markdown),
		headings: headingTexts(markdown).length,
		links: (markdown.match(/\]\(/g) ?? []).length,
		chosen: choice.source === source,
		...(selector ? { selector } : {}),
	})

	return [
		row('region', region?.markdown ?? '', 'region', region?.selector),
		row('text', page, 'page'),
		row('app', aria, 'aria'),
	].filter((entry) => entry.words > 0)
}
