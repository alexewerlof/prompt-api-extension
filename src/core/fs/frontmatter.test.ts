import { describe, expect, it } from 'vitest'
import { frontmatterBoolean, frontmatterNumber, parseFrontmatter, renderFrontmatter } from './frontmatter'

describe('parseFrontmatter', () => {
	it('splits a fenced block from the body', () => {
		const parsed = parseFrontmatter('---\ntitle: Prefers tabs\nmode: auto\n---\n\nUse tabs.\n')
		expect(parsed.data).toEqual({ title: 'Prefers tabs', mode: 'auto' })
		expect(parsed.body).toBe('Use tabs.\n')
	})

	it('reports how many lines precede the body, so a body line can be mapped back', () => {
		// Three fence lines, one blank line: a heading on the body's first line is line 5 of the
		// file when the file is counted from zero. `toc` prints one-based numbers, so it adds one.
		const parsed = parseFrontmatter('---\ntitle: x\n---\n\n# Head\n')
		expect(parsed.bodyLine).toBe(4)
		expect(parsed.body).toBe('# Head\n')
	})

	it('counts the blank lines it strips, so a hand-written file is not off by one', () => {
		expect(parseFrontmatter('---\ntitle: x\n---\n\n\n\n# Head\n').bodyLine).toBe(6)
		expect(parseFrontmatter('---\ntitle: x\n---\n# Head\n').bodyLine).toBe(3)
	})

	it('treats a file without frontmatter as all body', () => {
		expect(parseFrontmatter('Just text.\n')).toEqual({ data: {}, body: 'Just text.\n', bodyLine: 0 })
	})

	it('ignores a fence that never closes', () => {
		const text = '---\ntitle: x\n\nbody'
		expect(parseFrontmatter(text)).toEqual({ data: {}, body: text, bodyLine: 0 })
	})

	it('keeps a colon inside a quoted value', () => {
		expect(parseFrontmatter('---\ntitle: "a: b"\n---\n').data.title).toBe('a: b')
	})

	it('skips lines that are not key: value', () => {
		expect(parseFrontmatter('---\nnot a pair\ntitle: x\n---\n').data).toEqual({ title: 'x' })
	})

	it('normalises CRLF so a file written on Windows still parses', () => {
		expect(parseFrontmatter('---\r\ntitle: x\r\n---\r\n\r\nbody').data.title).toBe('x')
	})
})

describe('renderFrontmatter', () => {
	it('round-trips the values this app writes', () => {
		const text = renderFrontmatter(
			{ title: 'Prefers tabs', mode: 'auto', words: 412, truncated: false },
			'Use tabs.\n',
		)
		expect(text).toBe('---\ntitle: Prefers tabs\nmode: auto\nwords: 412\ntruncated: false\n---\n\nUse tabs.\n')
		const parsed = parseFrontmatter(text)
		expect(parsed.data).toEqual({ title: 'Prefers tabs', mode: 'auto', words: '412', truncated: 'false' })
		expect(parsed.body).toBe('Use tabs.\n')
	})

	it('quotes a value that would otherwise parse as something else', () => {
		const parsed = parseFrontmatter(renderFrontmatter({ title: 'a: b', empty: '' }, 'body'))
		expect(parsed.data.title).toBe('a: b')
		expect(parsed.data.empty).toBe('')
	})

	it('leaves a URL unquoted, because a colon alone never splits a line', () => {
		const text = renderFrontmatter({ url: 'https://example.com/pricing?plan=team' }, 'body')
		expect(text).toContain('url: https://example.com/pricing?plan=team\n')
		expect(parseFrontmatter(text).data.url).toBe('https://example.com/pricing?plan=team')
	})

	it('quotes a value that starts with a character a reader would treat as syntax', () => {
		expect(renderFrontmatter({ note: '- starts with a dash' }, '')).toContain('note: "- starts with a dash"')
	})

	it('omits undefined keys and returns the bare body when nothing is left', () => {
		expect(renderFrontmatter({ title: undefined }, '\nbody')).toBe('body')
	})
})

describe('typed readers', () => {
	it('reads numbers and booleans, and refuses nonsense', () => {
		const { data } = parseFrontmatter('---\nwords: 412\ntruncated: true\nbad: many\n---\n')
		expect(frontmatterNumber(data, 'words')).toBe(412)
		expect(frontmatterNumber(data, 'bad')).toBeUndefined()
		expect(frontmatterBoolean(data, 'truncated')).toBe(true)
		expect(frontmatterBoolean(data, 'missing')).toBeUndefined()
	})
})
