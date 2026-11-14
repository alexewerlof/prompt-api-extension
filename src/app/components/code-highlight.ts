import type { LanguageFn } from 'highlight.js'
import bash from 'highlight.js/lib/languages/bash'
import json from 'highlight.js/lib/languages/json'
import javascript from 'highlight.js/lib/languages/javascript'
import python from 'highlight.js/lib/languages/python'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import type { Element, RootContent } from 'hast'
import { createLowlight } from 'lowlight'
import type { CodeHighlighterPlugin, HighlightResult, HighlightToken } from 'streamdown'

/**
 * Syntax highlighting for the languages a local model actually emits.
 *
 * Seven grammars, chosen because they are what answers contain: JSON, JavaScript and
 * TypeScript (one grammar each), Python, bash, YAML, and the XML grammar that also covers
 * HTML, SVG and MathML. Every other fence renders as plain text — a language nobody reads
 * here is a grammar nobody downloads, and guessing with `highlightAuto` would colour an
 * answer wrongly.
 *
 * The highlighter is Streamdown's plugin interface rather than a rehype pass: Streamdown
 * hands the raw fence text to `highlight()` and renders the tokens itself, so anything done
 * to the `<pre><code>` element beforehand is discarded.
 *
 * The grammars come from `highlight.js` directly, not from `lowlight`: lowlight is only the
 * AST wrapper, and its bundled sets are `lowlight/all` (~190 grammars) and `lowlight/common`
 * (37, ours included) — 164 KB instead of 47 KB for the seven wanted here. So `highlight.js`
 * is a package this module imports and `package.json` declares it, at lowlight's own range
 * (`~11.11.0`) so npm keeps one copy instead of nesting a second under `lowlight`; a
 * declared range above that one resolves to a different version than the core that runs the
 * grammars. `dependencies` in the test file asserts the two ranges still match.
 */

const GRAMMARS: Readonly<Record<string, LanguageFn>> = { javascript, typescript, python, bash, json, yaml, xml }

const lowlight = createLowlight(GRAMMARS)

/**
 * Fence tags that name one of the seven grammars by another word.
 *
 * lowlight already registers the aliases each grammar declares (`js`, `jsx`, `mjs`, `cjs`,
 * `ts`, `tsx`, `mts`, `cts`, `py`, `sh`, `zsh`, `yml`, `html`, `svg`, `xhtml`, `xsl`,
 * `jsonc`), so this only adds the spellings a model writes that the grammars do not claim.
 */
const EXTRA_ALIASES: Readonly<Record<string, string>> = {
	node: 'javascript',
	python3: 'python',
	shell: 'bash',
	console: 'bash',
	mathml: 'xml',
	htm: 'xml',
}

/**
 * One CSS variable per token kind, defined in `tokens.css` for light and dark.
 *
 * Colours are variables rather than a theme object because the renderer writes a token's
 * colour into `--sdm-c` and its dark variant reads `--shiki-dark` — which nothing sets, so
 * dark mode falls back to the same `--sdm-c`. One variable per kind therefore follows the
 * theme on its own, with no second palette to keep in sync.
 */
const KEYWORD = 'var(--code-keyword)'
const STRING = 'var(--code-string)'
const NUMBER = 'var(--code-number)'
const COMMENT = 'var(--code-comment)'
const FUNCTION = 'var(--code-function)'
const ATTRIBUTE = 'var(--code-attribute)'
const BUILT_IN = 'var(--code-builtin)'
const VARIABLE = 'var(--code-variable)'

/**
 * Scope names are highlight.js's, not a theme's: the grammars emit `keyword`, `string`,
 * `title.function_` and so on, and every language in the set draws from the same small
 * vocabulary. A kind missing from this table renders in the surrounding text colour.
 */
const SCOPE_COLORS: Readonly<Record<string, string>> = {
	keyword: KEYWORD,
	// An XML/HTML tag name reads as the keyword of its line.
	tag: KEYWORD,
	name: KEYWORD,
	string: STRING,
	subst: STRING,
	number: NUMBER,
	literal: NUMBER,
	comment: COMMENT,
	// A Python docstring arrives as `meta`; it is prose, not code.
	meta: COMMENT,
	built_in: BUILT_IN,
	variable: VARIABLE,
	params: VARIABLE,
}

/** Colour for one grammar scope, or `undefined` for the text colour. */
function colorForScope(scope: string): string | undefined {
	// Function, class and inherited-class titles share the "it is a name" colour, and
	// attributes (`attr`, `attribute`, `selector-class`) share the "it is a key" colour.
	if (scope.startsWith('title')) return FUNCTION
	if (scope.startsWith('attr') || scope.startsWith('selector')) return ATTRIBUTE
	return SCOPE_COLORS[scope]
}

/** The line a token belongs to, created on first use. */
function lastLine(lines: HighlightToken[][]): HighlightToken[] {
	const line = lines.at(-1)
	if (line) return line
	const created: HighlightToken[] = []
	lines.push(created)
	return created
}

/**
 * Append text to the token lines, splitting on newlines.
 *
 * A text node can carry several lines (a multi-line comment, a template string), and it
 * arrives wrapped in the span of its scope, so the split happens here rather than at the
 * top level: every segment keeps the scope of the node it came from.
 */
function appendText(value: string, color: string | undefined, lines: HighlightToken[][]): void {
	const segments = value.split('\n')
	for (let index = 0; index < segments.length; index += 1) {
		if (index > 0) lines.push([])
		const segment = segments[index]
		// An empty segment is a blank line: an empty row is what the renderer draws as one.
		if (!segment) continue
		lastLine(lines).push(color ? { content: segment, color, htmlStyle: commentStyle(color) } : { content: segment })
	}
}

/** Comments are italic in most editors; the renderer copies `htmlStyle` onto the span. */
function commentStyle(color: string): Record<string, string> | undefined {
	return color === COMMENT ? { fontStyle: 'italic' } : undefined
}

/** Walk one grammar node list into the token rows Streamdown renders. */
function toTokens(nodes: readonly RootContent[], scope: string | undefined, lines: HighlightToken[][]): void {
	for (const node of nodes) {
		if (node.type === 'text') {
			appendText(node.value, scope ? colorForScope(scope) : undefined, lines)
			continue
		}
		if (node.type !== 'element') continue
		toTokens(node.children, scopeOf(node) ?? scope, lines)
	}
}

/** The innermost scope a nested span carries, if any, without highlight.js's class prefix. */
function scopeOf(node: Element): string | undefined {
	const names = node.properties?.className
	if (!Array.isArray(names)) return undefined
	const name = names.find((candidate): candidate is string => typeof candidate === 'string')
	return name?.replace(/^hljs-/, '')
}

/**
 * The grammar a fence tag names, after aliasing; `undefined` when it is not supported.
 *
 * lowlight resolves an alias to its grammar itself, so the tag it was given is returned
 * rather than a canonical name.
 */
function languageTag(tag: string): string | undefined {
	const name = tag.trim().toLowerCase()
	const candidate = EXTRA_ALIASES[name] ?? name
	return lowlight.registered(candidate) ? candidate : undefined
}

/** Whether a fence tag names one of the supported grammars. */
export function isSupportedLanguage(tag: string): boolean {
	return languageTag(tag) !== undefined
}

/** Plain text, one row per line, so an unsupported fence still reads as code. */
function plainText(code: string): HighlightResult {
	return { tokens: code.split('\n').map((line) => (line ? [{ content: line }] : [])) }
}

/** Highlight `code` as `language`; an unsupported language returns uncoloured rows. */
export function highlightCode(code: string, language: string): HighlightResult {
	const resolved = languageTag(language)
	if (!resolved) return plainText(code)

	const lines: HighlightToken[][] = [[]]
	toTokens(lowlight.highlight(resolved, code).children, undefined, lines)
	return { tokens: lines }
}

/**
 * Streamdown's code plugin.
 *
 * `highlight()` is synchronous — the grammars are in the same chunk as this module — so it
 * never returns `null` and never calls the callback. `themes` is ignored: the palette lives
 * in CSS variables so light and dark follow the app's theme attribute.
 *
 * `name` is the literal `"shiki"` because Streamdown's interface types it as one; nothing
 * reads it at runtime, and the plugin is ours rather than Shiki's.
 */
export const codePlugin: CodeHighlighterPlugin = {
	type: 'code-highlighter',
	name: 'shiki',
	highlight: (options) => highlightCode(options.code, options.language),
	supportsLanguage: (language) => isSupportedLanguage(language),
	getSupportedLanguages: () => Object.keys(GRAMMARS),
	// The pair Streamdown defaults to. Unused: the colours come from `--code-*`.
	getThemes: () => ['github-light', 'github-dark'],
}
