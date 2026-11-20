import { parseHeadings } from './headings'

/**
 * The page's title as the document's first heading.
 *
 * Every representation the pipeline can keep has the same hole: the text a chat receives has
 * no title in it. An extractor that folds a page's `<h1>` into its own `title` hands back a
 * body that starts at `##`; a title block that sits *beside* the prose is not in the winning
 * subtree at all; and the plain-text fallback is `innerText`, which may or may not open with
 * the heading. So `toc` had no `#` line to print, `toc -s "# …"` had nothing to ask for, and
 * the outline started one level below the page the model is reading.
 *
 * The title is put back here, once, and the page's own copy of it is what supplies the text
 * when there is one: a tab's title carries the site's name (`Pricing | Acme`), while the
 * `<h1>` is the page's own cleaner words (`Pricing`). Repeats are collapsed on the way,
 * because a sticky header puts the same heading above every section and each copy would
 * otherwise be an outline entry of its own.
 *
 * Idempotent: a document that already opens with its title comes back unchanged, so calling
 * it twice cannot double the heading.
 */

/** A title compared without layout: `A  B` and `a b` are the same title. */
function flat(text: string): string {
	return text.replace(/\s+/g, ' ').trim()
}

/** What a site's name is separated from the page's title by, in a tab's own title. */
const SEGMENT_SEPARATOR = /\s+[–—-]\s+|\s*[|·•>»]\s*|\s+\/\s+/g

/** Not a word: what a shortened title is cut from the longer one at. */
const TRAILING_SEPARATOR = /[^\p{L}\p{N}]/u

/** A segment this short is a word rather than a page's name — `AI`, not `Pricing`. */
const MIN_STAND_IN_CHARS = 3

/** Whether a heading is the page's title, or a shortened copy of it. */
function restates(heading: string, title: string): boolean {
	const own = flat(heading).toLowerCase()
	const whole = flat(title).toLowerCase()
	if (!own || !whole) return false
	if (own === whole) return true

	// `Pricing | Acme` and `Retries — Service handbook` name two things each: the page, then
	// the site it belongs to. A heading that equals one of those segments is the page's own
	// name for itself, which is the one worth printing. The length floor is what keeps a
	// section called `## AI` from being read as the title of `Machine Learning | AI`.
	const segments = whole
		.split(SEGMENT_SEPARATOR)
		.map((segment) => segment.trim())
		.filter(Boolean)
	if (own.length >= MIN_STAND_IN_CHARS && segments.includes(own)) return true

	// A title the tab cut short of its trailing separator, e.g. one built from a heading.
	if (!whole.startsWith(own)) return false
	const next = whole.charAt(own.length)
	return next !== '' && TRAILING_SEPARATOR.test(next) && own.length >= MIN_STAND_IN_CHARS
}

/**
 * Put `title` at the top of `markdown` as its first heading.
 *
 * The page's own heading is preferred over `title` when the document already has one that
 * stands in for it, and every copy of that heading is removed — the sticky-title shape would
 * otherwise list the page name once per section in the block's outline.
 */
export function withTitle(markdown: string, title: string): string {
	const body = markdown.trim()
	if (!body) return ''

	const headings = parseHeadings(body)
	const wanted = flat(title)
	const exact = headings.find((entry) => flat(entry.text).toLowerCase() === wanted.toLowerCase())
	const first = headings[0]
	const source = exact ?? (first && restates(first.text, wanted) ? first : undefined)
	const heading = flat(source?.text || wanted)
	if (!heading) return body

	if (headings.length === 0) {
		// Plain text: its first line is often the title already, so promote that line rather
		// than putting a second copy above it.
		const lines = body.split('\n')
		const index = lines.findIndex((line) => line.trim() !== '')
		if (index >= 0 && restates(lines[index] ?? '', heading)) {
			lines[index] = `# ${flat(lines[index] ?? '')}`
			return lines.join('\n').trim()
		}
		return `# ${heading}\n\n${body}`
	}

	const copies = new Set(
		headings
			.filter(
				(entry) => restates(entry.text, heading) || flat(entry.text).toLowerCase() === heading.toLowerCase(),
			)
			.map((entry) => entry.line),
	)
	const rest = body
		.split('\n')
		.filter((_line, index) => !copies.has(index))
		.join('\n')
		.trim()

	return rest ? `# ${heading}\n\n${rest}` : `# ${heading}`
}
