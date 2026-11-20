import type { LanguageFn } from 'highlight.js'
import bash from 'highlight.js/lib/languages/bash'
import json from 'highlight.js/lib/languages/json'
import javascript from 'highlight.js/lib/languages/javascript'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import type { Element, RootContent } from 'hast'
import { createLowlight } from 'lowlight'
import type { CodeHighlighterPlugin, HighlightResult, HighlightToken } from 'streamdown'
import { parseFrontmatter } from '../../core/fs/frontmatter'
import { basename, extensionOf } from '../../core/fs/path'

/**
 * Syntax highlighting for the languages a local model actually emits.
 *
 * Eight grammars, chosen because they are what answers contain and what the file explorer
 * shows: JSON, JavaScript and TypeScript (one grammar each), Python, bash, YAML, the XML
 * grammar that also covers HTML, SVG and MathML, and Markdown, whose own scopes colour a
 * transcript or a note. Every other fence renders as plain text — a language nobody reads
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

const GRAMMARS: Readonly<Record<string, LanguageFn>> = {
	javascript,
	typescript,
	python,
	bash,
	json,
	yaml,
	xml,
	markdown,
}

const lowlight = createLowlight(GRAMMARS)

/**
 * Fence tags that name one of the seven grammars by another word.
 *
 * lowlight already registers the aliases each grammar declares (`js`, `jsx`, `mjs`, `cjs`,
 * `ts`, `tsx`, `mts`, `cts`, `py`, `sh`, `zsh`, `yml`, `html`, `svg`, `xhtml`, `xsl`,
 * `jsonc`, `md`, `mkdown`, `mkd`), so this only adds the spellings a model writes and the
 * extensions the explorer meets that the grammars do not claim.
 *
 * `jsonl` and `ndjson` are JSON one object per line, which is what a chat's `history.jsonl`
 * is; the JSON grammar parses each line because its modes are not line-anchored, so the file
 * gains highlighting without a second grammar to keep in step.
 */
const EXTRA_ALIASES: Readonly<Record<string, string>> = {
	node: 'javascript',
	python3: 'python',
	shell: 'bash',
	console: 'bash',
	mathml: 'xml',
	htm: 'xml',
	jsonl: 'json',
	ndjson: 'json',
}

/**
 * Every tag that names the markdown grammar — its name and the aliases it declares.
 *
 * Only a markdown document has frontmatter, so only a markdown document is split at it. The
 * list is the grammar's own (`highlight.js/lib/languages/markdown.js`), which lowlight resolves
 * but does not expose; a tag missing here would colour the block as prose again.
 */
const MARKDOWN_TAGS: ReadonlySet<string> = new Set(['markdown', 'md', 'mkdown', 'mkd'])

/**
 * The grammar a document's frontmatter is read with.
 *
 * A `---` fenced block of `key: value` lines is YAML's shape, and the YAML grammar already
 * ships for `yml` files: its `attr`, `string`, `number` and `meta` scopes are exactly the parts
 * of a frontmatter block a reader wants told apart, so this adds no scope and no grammar.
 */
const FRONTMATTER_LANGUAGE = 'yaml'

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
	// Markdown. A heading is the keyword of its document, a bullet the punctuation that opens
	// a line, an inline or fenced `code` the same brown/red a string gets, a quote prose, and
	// a link its address. There is one heading colour whatever the level: highlight.js reports
	// the whole line as `section`, so shading by depth would need a parser of our own.
	section: KEYWORD,
	bullet: ATTRIBUTE,
	code: STRING,
	quote: COMMENT,
	link: NUMBER,
	symbol: ATTRIBUTE,
}

/**
 * What one scope paints: a colour, and the few traits a palette cannot carry.
 *
 * A comment and an emphasis are italic, a markdown heading and bold text are bold — three
 * weights a `--code-*` variable cannot express, and `htmlStyle` is the field the renderer
 * copies onto the span for exactly this.
 */
interface TokenStyle {
	color?: string
	htmlStyle?: Record<string, string>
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
function appendText(value: string, style: TokenStyle | undefined, lines: HighlightToken[][]): void {
	const segments = value.split('\n')
	for (let index = 0; index < segments.length; index += 1) {
		if (index > 0) lines.push([])
		const segment = segments[index]
		// An empty segment is a blank line: an empty row is what the renderer draws as one.
		if (!segment) continue
		lastLine(lines).push(style ? { content: segment, ...style } : { content: segment })
	}
}

/** The weight or slant one scope adds, independent of its colour. */
function shapeForScope(scope: string): Record<string, string> | undefined {
	if (scope === 'strong' || scope === 'section') return { fontWeight: 'bold' }
	if (scope === 'emphasis' || scope === 'comment' || scope === 'quote') return { fontStyle: 'italic' }
	return undefined
}

/** Everything one grammar scope paints, or `undefined` for the surrounding text colour. */
function styleForScope(scope: string): TokenStyle | undefined {
	// Function, class and inherited-class titles share the "it is a name" colour, and
	// attributes (`attr`, `attribute`, `selector-class`) share the "it is a key" colour.
	const color = scope.startsWith('title')
		? FUNCTION
		: scope.startsWith('attr') || scope.startsWith('selector')
			? ATTRIBUTE
			: SCOPE_COLORS[scope]
	const htmlStyle = shapeForScope(scope)
	if (!color && !htmlStyle) return undefined
	return { color, htmlStyle }
}

/** Walk one grammar node list into the token rows Streamdown renders. */
function toTokens(nodes: readonly RootContent[], scope: string | undefined, lines: HighlightToken[][]): void {
	for (const node of nodes) {
		if (node.type === 'text') {
			appendText(node.value, scope ? styleForScope(scope) : undefined, lines)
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

/**
 * The grammar a file's **extension** names, or `undefined` when it names none.
 *
 * Only the extension decides, with no look at the path: a rendered file whose name has no
 * extension (a symlink target, `/etc/passwd`) reads as text rather than as a guess, while a
 * capture — `pages/example.com/pricing-20261119-124007.md` — is markdown like any other `.md`.
 * `jsonl` and `ndjson` resolve through `EXTRA_ALIASES`, and every other extension (`md`, `ts`,
 * `py`, `sh`, `yml`, `html`, `svg`, …) through the aliases its grammar declares.
 */
export function languageForPath(path: string): string | undefined {
	const extension = extensionOf(basename(path))
	return extension && isSupportedLanguage(extension) ? extension : undefined
}

/** Plain text, one row per line, so an unsupported fence still reads as code. */
function plainText(code: string): HighlightResult {
	return { tokens: code.split('\n').map((line) => (line ? [{ content: line }] : [])) }
}

/** Highlight `code` as a grammar already resolved to a tag, one row per line. */
function highlightLines(resolved: string, code: string): HighlightToken[][] {
	const lines: HighlightToken[][] = [[]]
	toTokens(lowlight.highlight(resolved, code).children, undefined, lines)
	return lines
}

/**
 * A markdown document's leading frontmatter, split off the body it describes.
 *
 * What counts as frontmatter is `parseFrontmatter`'s answer, the same one `toc`, an agent file
 * and a skill are read by, so the block a reader sees coloured is the block the model is told
 * about. Both halves keep their own text: the file is printed byte for byte, only painted.
 */
function splitFrontmatter(code: string): { block: string; body: string } | undefined {
	const { bodyLine } = parseFrontmatter(code)
	if (bodyLine === 0) return undefined
	const lines = code.split('\n')
	return { block: lines.slice(0, bodyLine).join('\n'), body: lines.slice(bodyLine).join('\n') }
}

/**
 * Highlight `code` as `language`; an unsupported language returns uncoloured rows.
 *
 * A markdown document's frontmatter is read by the YAML grammar instead of by the markdown one,
 * which cannot tell a fence from prose: it takes the `---` that closes the block as a setext
 * heading's underline, so the last `key: value` line and the fence under it became one bold
 * heading, the opening fence became a horizontal rule and an `_` inside a value became emphasis.
 * The block is metadata — `name:`, `description:`, `tools:` — so it is painted as the
 * `key: value` document it is, and the body under it stays markdown.
 */
export function highlightCode(code: string, language: string): HighlightResult {
	const resolved = languageTag(language)
	if (!resolved) return plainText(code)

	const frontmatter = MARKDOWN_TAGS.has(resolved) ? splitFrontmatter(code) : undefined
	if (!frontmatter) return { tokens: highlightLines(resolved, code) }

	return {
		tokens: [
			...highlightLines(FRONTMATTER_LANGUAGE, frontmatter.block),
			...highlightLines(resolved, frontmatter.body),
		],
	}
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
