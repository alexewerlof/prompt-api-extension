import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { codePlugin, highlightCode, isSupportedLanguage, languageForPath } from './code-highlight'

const KEYWORD = 'var(--code-keyword)'
const STRING = 'var(--code-string)'
const NUMBER = 'var(--code-number)'
const COMMENT = 'var(--code-comment)'
const FUNCTION = 'var(--code-function)'
const ATTRIBUTE = 'var(--code-attribute)'
const BUILT_IN = 'var(--code-builtin)'
const VARIABLE = 'var(--code-variable)'

const tokensFor = (language: string, code: string) => highlightCode(code, language).tokens

/** The token whose content is exactly `content`, wherever it landed. */
const tokenWith = (language: string, code: string, content: string) =>
	tokensFor(language, code)
		.flat()
		.find((token) => token.content === content)

describe('isSupportedLanguage', () => {
	it('accepts the grammar names themselves', () => {
		for (const name of ['javascript', 'typescript', 'python', 'bash', 'json', 'yaml', 'xml', 'markdown']) {
			expect(isSupportedLanguage(name)).toBe(true)
		}
	})

	it('accepts the aliases the grammars already declare', () => {
		for (const alias of ['js', 'jsx', 'ts', 'tsx', 'py', 'sh', 'zsh', 'yml', 'html', 'svg', 'jsonc', 'md']) {
			expect(isSupportedLanguage(alias)).toBe(true)
		}
	})

	it('accepts the spellings a model writes that the grammars do not claim', () => {
		for (const alias of ['node', 'python3', 'shell', 'console', 'mathml', 'htm', 'jsonl', 'ndjson']) {
			expect(isSupportedLanguage(alias)).toBe(true)
		}
	})

	it('ignores case and surrounding space', () => {
		expect(isSupportedLanguage(' TS ')).toBe(true)
	})

	it('rejects anything outside the eight', () => {
		expect(isSupportedLanguage('rust')).toBe(false)
		expect(isSupportedLanguage('')).toBe(false)
	})
})

describe('highlightCode', () => {
	it('colours a JavaScript keyword, number, string and comment', () => {
		const code = 'const a = 42\nconst b = "text" // note'
		expect(tokenWith('javascript', code, 'const')?.color).toBe(KEYWORD)
		expect(tokenWith('javascript', code, '42')?.color).toBe(NUMBER)
		expect(tokenWith('javascript', code, '"text"')?.color).toBe(STRING)
		expect(tokenWith('javascript', code, '// note')?.color).toBe(COMMENT)
	})

	it('sets a comment in italics', () => {
		const comment = tokenWith('javascript', '// note\nconst a = 1', '// note')
		expect(comment?.htmlStyle).toEqual({ fontStyle: 'italic' })
		expect(tokenWith('javascript', 'const a = 1', 'const')?.htmlStyle).toBeUndefined()
	})

	it('colours a Python definition with the function colour', () => {
		const code = 'def total(a):\n    return a'
		expect(tokenWith('python', code, 'def')?.color).toBe(KEYWORD)
		expect(tokenWith('python', code, 'total')?.color).toBe(FUNCTION)
		expect(tokenWith('python', code, 'return')?.color).toBe(KEYWORD)
	})

	it('colours an XML tag name and its attribute', () => {
		const code = '<svg width="10"><path d="M0"/></svg>'
		expect(tokenWith('xml', code, 'svg')?.color).toBe(KEYWORD)
		expect(tokenWith('xml', code, 'width')?.color).toBe(ATTRIBUTE)
		expect(tokenWith('xml', code, '"10"')?.color).toBe(STRING)
	})

	it('colours a YAML key as an attribute', () => {
		expect(tokenWith('yaml', 'name: value', 'name:')?.color).toBe(ATTRIBUTE)
		expect(tokenWith('yaml', 'name: value', 'value')?.color).toBe(STRING)
	})

	it('colours a bash built-in and variable', () => {
		const code = 'echo "$f"'
		expect(tokenWith('bash', code, 'echo')?.color).toBe(BUILT_IN)
		expect(tokenWith('bash', code, '$f')?.color).toBe(VARIABLE)
	})

	it('leaves JSON punctuation uncoloured', () => {
		expect(tokenWith('json', '{"a": 1}', '{')?.color).toBeUndefined()
		expect(tokenWith('json', '{"a": 1}', '"a"')?.color).toBe(ATTRIBUTE)
	})

	it('colours every line of a JSONL sample, which is one object per line', () => {
		const code = '{"seq":1,"type":"chat.created"}\n{"seq":2,"type":"turn.started"}'
		const tokens = tokensFor('jsonl', code)
		// A grammar that gave up on the whole file would report one uncoloured row.
		expect(tokens).toHaveLength(2)
		for (const line of tokens) {
			expect(line.some((token) => token.color === ATTRIBUTE)).toBe(true)
			expect(line.some((token) => token.color === NUMBER)).toBe(true)
		}
	})

	it('colours a markdown heading, a bullet, inline code and a link', () => {
		const code = '## Teams\n- a `b` and [c](https://example.com)'
		// The heading scope covers the whole line, marker included: highlight.js reports one span
		// per heading, so the markers are painted with the words they open.
		const heading = tokenWith('markdown', code, '## Teams')
		expect(heading?.color).toBe(KEYWORD)
		expect(heading?.htmlStyle).toEqual({ fontWeight: 'bold' })
		expect(tokenWith('markdown', code, '-')?.color).toBe(ATTRIBUTE)
		expect(tokenWith('markdown', code, '`b`')?.color).toBe(STRING)
		expect(tokenWith('markdown', code, 'c')?.color).toBe(STRING)
		expect(tokenWith('markdown', code, 'https://example.com')?.color).toBe(NUMBER)
	})

	it('sets a markdown emphasis and strong span in their own weight', () => {
		const code = 'a **b** and _c_'
		expect(tokenWith('markdown', code, '**b**')?.htmlStyle).toEqual({ fontWeight: 'bold' })
		expect(tokenWith('markdown', code, '_c_')?.htmlStyle).toEqual({ fontStyle: 'italic' })
	})

	it('sets a markdown quote in italics, as prose', () => {
		const quote = tokenWith('markdown', '> quoted\n', '> quoted')
		expect(quote?.color).toBe(COMMENT)
		expect(quote?.htmlStyle).toEqual({ fontStyle: 'italic' })
	})

	it('colours a markdown frontmatter block as the key/value document it is', () => {
		const code = [
			'---',
			'name: Deep research',
			'tools: search_web, read_page',
			'max-steps: 8',
			'---',
			'',
			'Body.',
		].join('\n')
		expect(tokenWith('markdown', code, 'name:')?.color).toBe(ATTRIBUTE)
		expect(tokenWith('markdown', code, 'Deep')?.color).toBe(STRING)
		expect(tokenWith('markdown', code, 'max-steps:')?.color).toBe(ATTRIBUTE)
		expect(tokenWith('markdown', code, '8')?.color).toBe(NUMBER)
		// Both fences are the block's delimiters, not a horizontal rule and not an underline.
		for (const fence of tokensFor('markdown', code).filter((line) =>
			line.some((token) => token.content === '---'),
		)) {
			expect(fence.map((token) => token.color)).toEqual([COMMENT])
			expect(fence[0]?.htmlStyle).toBeUndefined()
		}
	})

	it('does not read the fence that closes the frontmatter as a setext heading', () => {
		const code = '---\ndescription: one line\nmax-steps: 8\n---\n\n# Head'
		// The markdown grammar would paint `max-steps: 8` and the fence under it as one bold
		// heading, because a line over a line of dashes is how a setext heading is written.
		const bold = tokensFor('markdown', code)
			.flat()
			.filter((token) => token.htmlStyle?.fontWeight === 'bold')
		expect(bold.map((token) => token.content)).toEqual(['# Head'])
	})

	it('leaves an underscore in a frontmatter value alone', () => {
		const code = '---\ntools: search_web, read_page\n---\n'
		expect(tokenWith('markdown', code, 'read_page,')?.htmlStyle).toBeUndefined()
	})

	it('keeps the body under the frontmatter as markdown, one row per line', () => {
		const code = '---\nname: x\n---\n\n## Section\n\n- a `b`'
		const tokens = tokensFor('markdown', code)
		expect(tokens).toHaveLength(7)
		expect(tokenWith('markdown', code, '## Section')?.color).toBe(KEYWORD)
		expect(tokenWith('markdown', code, '`b`')?.color).toBe(STRING)
		// Every byte is still there: the block is split to be painted, never to be rewritten.
		expect(tokens.map((line) => line.map((token) => token.content).join('')).join('\n')).toBe(code)
	})

	it('splits frontmatter only in markdown, where it is frontmatter', () => {
		// `parseFrontmatter` accepts this text, so a split that ran for every grammar would
		// paint both fences as YAML's `meta` scope; Python has no such scope.
		const code = '---\nkey: value\n---'
		expect(
			tokensFor('python', code)
				.flat()
				.some((token) => token.color === COMMENT),
		).toBe(false)
	})

	it('keeps a scope across the lines of a multi-line comment', () => {
		const tokens = tokensFor('javascript', '/* one\ntwo */\nconst a = 1')
		expect(tokens).toHaveLength(3)
		expect(tokens[0]?.map((token) => token.color)).toEqual([COMMENT])
		expect(tokens[1]?.map((token) => token.color)).toEqual([COMMENT])
	})

	it('returns one row per line', () => {
		expect(tokensFor('javascript', 'const a = 1\nconst b = 2')).toHaveLength(2)
	})

	it('keeps a blank line as an empty row', () => {
		const tokens = tokensFor('javascript', 'const a = 1\n\nconst b = 2')
		expect(tokens).toHaveLength(3)
		expect(tokens[1]).toEqual([])
	})

	it('renders an unsupported language as uncoloured text', () => {
		const tokens = tokensFor('rust', 'fn main() {\n    let a = 1;\n}')
		expect(tokens).toHaveLength(3)
		expect(tokens.flat().every((token) => token.color === undefined)).toBe(true)
		expect(
			tokens
				.flat()
				.map((token) => token.content)
				.join(''),
		).toBe('fn main() {    let a = 1;}')
	})

	it('returns one empty row for empty code', () => {
		expect(tokensFor('javascript', '')).toEqual([[]])
		expect(tokensFor('rust', '')).toEqual([[]])
	})
})

describe('languageForPath', () => {
	it('reads the extension, so a chat log is JSON', () => {
		expect(languageForPath('/var/chats/abc/history.jsonl')).toBe('jsonl')
		expect(languageForPath('/home/user/notes.ndjson')).toBe('ndjson')
		expect(languageForPath('/home/user/Documents/config.json')).toBe('json')
	})

	it('reads a markdown document as markdown', () => {
		expect(languageForPath('/var/chats/abc/transcript.md')).toBe('md')
		expect(languageForPath('/home/user/Documents/readme.markdown')).toBe('markdown')
	})

	it('names no grammar for a file without an extension', () => {
		// The explorer shows what the file is, not what its record used to be: a name with no
		// extension reads as text.
		expect(languageForPath('/var/chats/abc/pages')).toBeUndefined()
		expect(languageForPath('/etc/passwd')).toBeUndefined()
		expect(languageForPath('/bin/grep')).toBeUndefined()
	})

	it('reads a capture as markdown, because its file is a document', () => {
		expect(languageForPath('/var/chats/abc/pages/example.com/pricing-20261119-124007.md')).toBe('md')
	})

	it('names no grammar for an extension outside the eight', () => {
		expect(languageForPath('/home/user/main.rs')).toBeUndefined()
		expect(languageForPath('/home/user/.incoming')).toBeUndefined()
	})
})

describe('codePlugin', () => {
	const options = {
		code: 'const a = 1',
		language: 'javascript',
		themes: ['github-light', 'github-dark'] as [string, string],
	}

	it('declares itself as a code highlighter', () => {
		expect(codePlugin.type).toBe('code-highlighter')
		expect(codePlugin.name).toBe('shiki')
	})

	it('supports the eight grammars and nothing else', () => {
		expect(codePlugin.getSupportedLanguages()).toEqual([
			'javascript',
			'typescript',
			'python',
			'bash',
			'json',
			'yaml',
			'xml',
			'markdown',
		])
		expect(codePlugin.supportsLanguage('ts')).toBe(true)
		expect(codePlugin.supportsLanguage('svg')).toBe(true)
		expect(codePlugin.supportsLanguage('md')).toBe(true)
		expect(codePlugin.supportsLanguage('rust')).toBe(false)
	})

	it('highlights synchronously, without waiting for a callback', () => {
		let called = false
		const result = codePlugin.highlight({ ...options }, () => {
			called = true
		})
		if (!result) throw new Error('the plugin must highlight without a callback')
		expect(called).toBe(false)
		expect(result.tokens.flat().some((token) => token.color === KEYWORD)).toBe(true)
	})
})

describe('dependencies', () => {
	interface Package {
		dependencies?: Record<string, string>
		devDependencies?: Record<string, string>
	}

	const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as Package

	it('declares highlight.js, which this module imports directly', () => {
		// lowlight carries it as an ordinary dependency, so it would be installed either way —
		// but a package a module imports has to be declared, or the import only resolves
		// because npm happened to hoist it.
		expect(read('../../../package.json').dependencies?.['highlight.js']).toBeDefined()
	})

	it('declares it at the range lowlight itself requires, so npm keeps one copy', () => {
		const declared = read('../../../package.json').dependencies?.['highlight.js']
		const required = read('../../../node_modules/lowlight/package.json').dependencies?.['highlight.js']
		// A wider range resolves to a newer highlight.js at the root and nests lowlight's own
		// copy: two versions, with the grammars not matching the core that runs them.
		expect(declared).toBe(required)
	})

	it('declares the hast types this module imports', () => {
		expect(read('../../../package.json').devDependencies?.['@types/hast']).toBeDefined()
	})
})
