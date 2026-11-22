/**
 * The extension manifest, for a page that runs outside the extension.
 *
 * A page inside the extension answers `chrome.runtime.getManifest()` from the browser. The
 * web harness has no `chrome` namespace at all, so `src/platform/chrome.ts` falls back to
 * `window.__LB_AI_MANIFEST__`, and one of the two dev servers has to put it there:
 *
 * - `scripts/dev.js` (Vite's dev server) through `transformIndexHtml`, reading `public/`,
 *   because a dev server is started before any build exists;
 * - `scripts/serve.js` (the static server over `dist/`) into every HTML file it hands out,
 *   reading the copy the build wrote.
 *
 * One definition, because the tag's shape and the fallback in `chrome.ts` are one contract.
 */
import { readFileSync } from 'node:fs'

/** The tag, or `{}` when there is no manifest to read — the page then reports a dev version. */
export function manifestScript(manifestPath) {
	let manifest = '{}'
	try {
		manifest = readFileSync(manifestPath, 'utf8')
	} catch {
		// No build (and no public/) yet; the panel names itself a development build.
	}
	return `<script>window.__LB_AI_MANIFEST__=${manifest}</script>`
}

/** The same tag inside an HTML document, before `</head>` when there is one. */
export function withManifest(html, manifestPath) {
	const tag = manifestScript(manifestPath)
	return html.includes('</head>') ? html.replace('</head>', `${tag}</head>`) : `${tag}${html}`
}

/** The same injection as a Vite plugin, for the dev server. */
export function harnessManifestPlugin(manifestPath) {
	return {
		name: 'lbai-harness-manifest',
		transformIndexHtml: (html) => withManifest(html, manifestPath),
	}
}
