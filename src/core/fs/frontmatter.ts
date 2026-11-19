/**
 * The frontmatter a file carries, as `---` fenced `key: value` lines.
 *
 * Deliberately not YAML: the repo has no YAML parser, the values this app writes are all
 * single-line scalars, and a subset that can be parsed in twenty lines is one fewer dependency
 * to keep current. A file without frontmatter is legal — the filename is then the title — so a
 * document the user wrote by hand is still a valid memory or page.
 */

export interface FrontmatterDocument {
	data: Record<string, string>
	body: string
	/**
	 * How many lines of the file precede `body`.
	 *
	 * A heading's line number is only meaningful against the file on disk, and `body` has the
	 * block removed, so a caller that parses the body (`toc`) adds this back to every number it
	 * prints. It counts past the closing fence *and* the blank lines that were stripped, so the
	 * arithmetic is right for a hand-written file with two blank lines after the block as well as
	 * for the one blank line this renderer writes. Zero when there is no frontmatter.
	 */
	bodyLine: number
}

const FENCE = '---'

export function parseFrontmatter(text: string): FrontmatterDocument {
	const normalized = text.replace(/\r\n/g, '\n')
	if (!normalized.startsWith(`${FENCE}\n`)) return { data: {}, body: text, bodyLine: 0 }

	const end = normalized.indexOf(`\n${FENCE}`, FENCE.length)
	if (end === -1) return { data: {}, body: text, bodyLine: 0 }

	const block = normalized.slice(FENCE.length + 1, end)
	const fenceEnd = end + 1 + FENCE.length
	const afterFence = normalized.slice(fenceEnd)
	const body = afterFence.replace(/^\n+/, '')
	const data: Record<string, string> = {}
	for (const line of block.split('\n')) {
		const cut = line.indexOf(':')
		if (cut <= 0) continue
		const key = line.slice(0, cut).trim()
		const value = line.slice(cut + 1).trim()
		if (!key) continue
		data[key] = unwrap(value)
	}
	return { data, body, bodyLine: countNewlines(normalized.slice(0, fenceEnd + (afterFence.length - body.length))) }
}

/** Lines before `text` ends, which is the 0-based line the text after it starts on. */
function countNewlines(text: string): number {
	let count = 0
	for (const character of text) {
		if (character === '\n') count += 1
	}
	return count
}

/** Strip one layer of quotes, so `title: "a: b"` round-trips. */
function unwrap(value: string): string {
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n')
	}
	if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1)
	return value
}

/**
 * Quote a value only when it would otherwise parse as something else.
 *
 * A URL is the common case and must stay readable: `url: https://example.com/pricing` parses
 * correctly, because the only colon that splits a line is the first one and a colon inside a
 * value is harmless unless a space follows it. Quoting every value that contains a colon would
 * make every page's frontmatter harder to read for no gain.
 */
function formatValue(value: string): string {
	if (value === '') return '""'
	const colonThenSpace = value.includes(': ')
	const edgeWhitespace = value.startsWith(' ') || value.endsWith(' ') || value.startsWith('\t')
	const looksSpecial = /^[-?#&*!|>'"%@`[\]{},]/.test(value)
	if (!colonThenSpace && !edgeWhitespace && !looksSpecial && !value.includes('\n')) return value
	return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
}

/** Render a document with its frontmatter. Keys keep the order they are given in. */
export function renderFrontmatter(data: Record<string, string | number | boolean | undefined>, body: string): string {
	const lines: string[] = []
	for (const [key, value] of Object.entries(data)) {
		if (value === undefined) continue
		lines.push(`${key}: ${formatValue(String(value))}`)
	}
	const trimmed = body.replace(/^\n+/, '')
	if (lines.length === 0) return trimmed
	return `${FENCE}\n${lines.join('\n')}\n${FENCE}\n\n${trimmed}`
}

export function frontmatterNumber(data: Record<string, string>, key: string): number | undefined {
	const raw = data[key]
	if (raw === undefined) return undefined
	const value = Number(raw)
	return Number.isFinite(value) ? value : undefined
}

export function frontmatterBoolean(data: Record<string, string>, key: string): boolean | undefined {
	const raw = data[key]?.toLowerCase()
	if (raw === undefined) return undefined
	if (raw === 'true' || raw === 'yes') return true
	if (raw === 'false' || raw === 'no') return false
	return undefined
}
