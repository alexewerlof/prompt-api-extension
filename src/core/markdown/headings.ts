import MarkdownIt from 'markdown-it'

/**
 * The heading structure of a markdown document.
 *
 * One parser, two callers: the capture pipeline (`src/browser/extract/sections.ts`) splits a page
 * into chunks with these boundaries, and the `toc` command prints them. A second, hand-written
 * scan would let the two disagree, and the disagreement would be silent — a heading is a line
 * starting with `#` only when it is not inside a fenced code block, which is exactly the case a
 * `RegExp` gets wrong (`# comment` in a Python sample is not a section).
 */

export interface MarkdownHeading {
	/** 1–6, from the `h1`…`h6` tag the parser opened. */
	level: number
	/** The heading's text, trimmed. Empty for a heading the page left blank. */
	text: string
	/**
	 * 0-based line of the heading **in the text that was parsed**.
	 *
	 * The text, not the file: a caller that parses a body without its frontmatter has to add the
	 * lines the frontmatter occupied, or every number it prints will be short by that much.
	 */
	line: number
}

/** The parser is stateless; one instance for every call, so a document cannot affect another. */
const parser = new MarkdownIt()

/** Every heading of `markdown`, in document order. */
export function parseHeadings(markdown: string): MarkdownHeading[] {
	const tokens = parser.parse(markdown, {})
	const headings: MarkdownHeading[] = []

	for (const [index, token] of tokens.entries()) {
		if (token.type !== 'heading_open') continue
		// The text lives in the `inline` token that follows, not in the opening tag.
		const inline = tokens[index + 1]
		headings.push({
			level: Number(token.tag.replace('h', '')) || 1,
			text: (inline?.content ?? '').trim(),
			line: token.map?.[0] ?? 0,
		})
	}

	return headings
}
