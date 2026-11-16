import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

const TRACKING_PARAMETERS = [
	'utm_source',
	'utm_medium',
	'utm_campaign',
	'utm_term',
	'utm_content',
	'utm_id',
	'gclid',
	'fbclid',
	'mc_cid',
	'mc_eid',
	'ref',
	'ref_src',
]

/** Remove tracking parameters but keep the rest of the URL intact. */
export function cleanUrl(href: string): string {
	try {
		const url = new URL(href)
		for (const parameter of TRACKING_PARAMETERS) url.searchParams.delete(parameter)
		return url.toString()
	} catch {
		return href
	}
}

function normalizeBlankLines(markdown: string): string {
	return (
		markdown
			.replace(/\r\n/g, '\n')
			// Turndown pads list markers (`-   item`); one space is enough and cheaper.
			.replace(/^(\s*)[-*+]\s{2,}/gm, '$1- ')
			.replace(/[ \t]+$/gm, '')
			.replace(/\n{3,}/g, '\n\n')
			.trim()
	)
}

/**
 * Whether a table begins with a heading row, which is the only shape GFM can express.
 *
 * A faithful copy of the private `isHeadingRow`/`isFirstTbody` pair inside
 * `turndown-plugin-gfm`: that helper decides which tables the plugin converts and which it
 * keeps as raw HTML, and this decides the exact complement. If the two ever disagree, a
 * heading table is converted by the wrong rule, so `markdown.test.ts` asserts that a
 * `<thead>` table still comes out as a GFM table.
 *
 * A table with no rows is not heading-shaped — the plugin's own check would throw on it.
 */
function startsWithHeadingRow(table: HTMLTableElement): boolean {
	const first = table.rows[0]
	if (!first) return false
	const parent = first.parentNode as Element | null
	if (!parent) return false
	if (parent.nodeName === 'THEAD') return true
	if (parent.firstChild !== first) return false

	const previous = parent.previousSibling
	const firstBody =
		parent.nodeName === 'TBODY' &&
		(!previous || (previous.nodeName === 'THEAD' && /^\s*$/i.test(previous.textContent ?? '')))
	if (parent.nodeName !== 'TABLE' && !firstBody) return false

	return Array.from(first.childNodes).every((cell) => cell.nodeName === 'TH')
}

function createService(): TurndownService {
	const service = new TurndownService({
		headingStyle: 'atx',
		hr: '---',
		bulletListMarker: '-',
		codeBlockStyle: 'fenced',
		fence: '```',
		emDelimiter: '*',
		strongDelimiter: '**',
		linkStyle: 'inlined',
	})

	service.use(gfm)

	/*
	 * A table with no heading row cannot be a markdown table: GFM needs a header, so
	 * `turndown-plugin-gfm` reacts by keeping the whole `<table>` as raw HTML. That markup
	 * then arrives in the prompt as inert text — `rehype-raw` is deliberately off, so it is
	 * not even a table — which is worse than the structure it had. A shop's specification
	 * table is the usual case (two columns, no `<th>`), and it becomes a list of rows.
	 *
	 * This rule wins over the plugin's `keep` on its own: `rules.forNode` consults added
	 * rules before kept ones, so a heading-less table never reaches the keep.
	 */
	service.addRule('tableWithoutHeading', {
		filter: (node) => node.nodeName === 'TABLE' && !startsWithHeadingRow(node as HTMLTableElement),
		replacement: (_content, node) => {
			const table = node as HTMLTableElement
			const lines: string[] = []
			for (const row of Array.from(table.rows)) {
				const cells = Array.from(row.cells)
					.map((cell) =>
						service
							.turndown(cell)
							.replace(/\s*\n+\s*/g, ' ')
							.trim(),
					)
					.filter(Boolean)
				if (cells.length === 0) continue
				// Two columns are a key and its value — the shape of every specification table.
				// Anything wider is joined, because guessing which column is the label would
				// be a guess.
				const [key, value] = cells
				if (cells.length === 2 && row.cells.length === 2 && key !== undefined && value !== undefined) {
					// A key the page already emphasised keeps its own markup instead of gaining a
					// second pair of asterisks.
					const label = key.startsWith('**') && key.endsWith('**') ? key : `**${key}**`
					lines.push(`- ${label} — ${value}`)
				} else {
					lines.push(`- ${cells.join(' | ')}`)
				}
			}
			return lines.length ? `\n\n${lines.join('\n')}\n\n` : ''
		},
	})

	// Content that survives the extractor but is never useful in markdown.
	service.remove(['script', 'style', 'noscript', 'template', 'canvas', 'form', 'input', 'button'])

	// Fenced code blocks with the language from `class="language-<lang>"`.
	service.addRule('fencedCodeBlock', {
		filter: (node) => node.nodeName === 'PRE' && node.firstChild !== null && node.firstChild.nodeName === 'CODE',
		replacement: (_content, node) => {
			const code = node.firstChild as HTMLElement
			const className = code.getAttribute('class') ?? ''
			const language = /(?:language|lang)-([\w+#-]+)/.exec(className)?.[1] ?? ''
			const text = (code.textContent ?? '').replace(/\n+$/, '')
			return `\n\n\`\`\`${language}\n${text}\n\`\`\`\n\n`
		},
	})

	// Inline code that carries only a language class should not become a code block.
	service.addRule('inlineCode', {
		filter: (node) => node.nodeName === 'CODE' && node.parentNode?.nodeName !== 'PRE',
		replacement: (content) => {
			const text = content.replace(/\n/g, ' ')
			if (!text) return ''
			const fence = text.includes('`') ? '``' : '`'
			return `${fence}${text}${fence}`
		},
	})

	service.addRule('figure', {
		filter: 'figure',
		replacement: (content, node) => {
			const caption = node.querySelector('figcaption')?.textContent?.trim()
			const image = node.querySelector('img')
			const alt = image?.getAttribute('alt')?.trim()
			const src = image?.getAttribute('src')
			const parts: string[] = []
			if (src) parts.push(`![${alt || caption || ''}](${src})`)
			else if (caption) parts.push(`*${caption}*`)
			else parts.push(content.trim())
			if (caption && src) parts.push(`*${caption}*`)
			return `\n\n${parts.filter(Boolean).join('\n\n')}\n\n`
		},
	})

	service.addRule('details', {
		filter: 'details',
		replacement: (content) => `\n\n${content.trim()}\n\n`,
	})

	service.addRule('summary', {
		filter: 'summary',
		replacement: (content) => `**${content.trim()}**\n\n`,
	})

	service.addRule('kbd', {
		filter: 'kbd',
		replacement: (content) => `\`${content.trim()}\``,
	})

	service.addRule('links', {
		filter: (node) => node.nodeName === 'A' && Boolean((node as HTMLAnchorElement).getAttribute('href')),
		replacement: (content, node) => {
			const href = cleanUrl((node as HTMLAnchorElement).getAttribute('href') ?? '')
			const text = content.trim() || href
			if (!href || href.startsWith('javascript:')) return text
			// `[https://example.com/x](https://example.com/x)` pays for the URL twice.
			const strip = (value: string) => value.replace(/^https?:\/\/(www\.)?/, '')
			if (text === href || strip(text) === strip(href)) return text
			return `[${text}](${href})`
		},
	})

	service.addRule('images', {
		filter: 'img',
		replacement: (_content, node) => {
			const src = (node as HTMLImageElement).getAttribute('src') ?? ''
			if (!src || src.startsWith('data:')) return ''
			const alt = (node as HTMLImageElement).getAttribute('alt') ?? ''
			// Without alt text the URL is a token cost with nothing behind it.
			if (!alt.trim()) return ''
			return `![${alt}](${src})`
		},
	})

	return service
}

const service = createService()

export function htmlToMarkdown(html: string): string {
	if (!html.trim()) return ''
	return normalizeBlankLines(service.turndown(html))
}
