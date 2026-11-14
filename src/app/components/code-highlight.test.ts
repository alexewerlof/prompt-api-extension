import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { codePlugin, highlightCode, isSupportedLanguage } from './code-highlight'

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
		for (const name of ['javascript', 'typescript', 'python', 'bash', 'json', 'yaml', 'xml']) {
			expect(isSupportedLanguage(name)).toBe(true)
		}
	})

	it('accepts the aliases the grammars already declare', () => {
		for (const alias of ['js', 'jsx', 'ts', 'tsx', 'py', 'sh', 'zsh', 'yml', 'html', 'svg', 'jsonc']) {
			expect(isSupportedLanguage(alias)).toBe(true)
		}
	})

	it('accepts the spellings a model writes that the grammars do not claim', () => {
		for (const alias of ['node', 'python3', 'shell', 'console', 'mathml', 'htm']) {
			expect(isSupportedLanguage(alias)).toBe(true)
		}
	})

	it('ignores case and surrounding space', () => {
		expect(isSupportedLanguage(' TS ')).toBe(true)
	})

	it('rejects anything outside the seven', () => {
		expect(isSupportedLanguage('rust')).toBe(false)
		expect(isSupportedLanguage('markdown')).toBe(false)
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

	it('supports the seven grammars and nothing else', () => {
		expect(codePlugin.getSupportedLanguages()).toEqual([
			'javascript',
			'typescript',
			'python',
			'bash',
			'json',
			'yaml',
			'xml',
		])
		expect(codePlugin.supportsLanguage('ts')).toBe(true)
		expect(codePlugin.supportsLanguage('svg')).toBe(true)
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
