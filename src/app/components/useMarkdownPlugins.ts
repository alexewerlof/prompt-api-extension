import { useEffect, useMemo, useState } from 'react'
import type { PluginConfig } from 'streamdown'
import { codePlugin } from './code-highlight'

/**
 * Syntax highlighting is eager and math is not, because only one of them is big.
 *
 * The highlighter is one ~47 KB chunk that any answer with a code block needs, and loading
 * it on demand only bought a flash of uncoloured code before the plugin arrived — the chunk
 * is read from the extension's own files, so there was nothing to wait for. KaTeX is
 * different: it brings a stylesheet and its fonts, so it stays in its own chunk and is
 * fetched only when the setting is on and a `$$…$$` block actually appears.
 *
 * The loaded math plugin is kept in module scope: every message in a transcript shares one
 * copy, and a transcript re-render must not re-import anything.
 */
let mathPlugin: PluginConfig['math']
let mathLoad: Promise<void> | undefined

function loadMath(): Promise<void> {
	mathLoad ??= Promise.all([
		import('@streamdown/math').then((module) => {
			mathPlugin = module.math
		}),
		// KaTeX's stylesheet brings its fonts with it, so it loads with the plugin.
		import('katex/dist/katex.min.css').then(() => undefined),
	])
		.then(() => undefined)
		// A failed chunk fetch must not poison the cache: forget it so a later attempt retries.
		.catch(() => {
			mathLoad = undefined
		})
	return mathLoad
}

export interface MarkdownPluginOptions {
	math: boolean
}

/**
 * Resolve the Streamdown plugin object for the current rendering settings.
 *
 * The returned object is reference-stable while the math setting and its load state are,
 * which matters because Streamdown memoises on `plugins`.
 */
export function useMarkdownPlugins({ math }: MarkdownPluginOptions): PluginConfig {
	const [mathReady, setMathReady] = useState(() => Boolean(mathPlugin))

	useEffect(() => {
		if (!math) return

		let cancelled = false
		void loadMath().then(() => {
			if (!cancelled) setMathReady(Boolean(mathPlugin))
		})
		return () => {
			cancelled = true
		}
	}, [math])

	return useMemo(() => {
		const plugins: PluginConfig = { code: codePlugin }
		if (math && mathReady && mathPlugin) plugins.math = mathPlugin
		return plugins
	}, [math, mathReady])
}
