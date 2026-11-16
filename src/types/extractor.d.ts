/**
 * The extraction is authored as modules in `src/browser/extract/inject/` and assembled into a
 * single self-contained function at build time, by `scripts/extract-source.js`, because
 * `chrome.scripting.executeScript({ func })` serializes the function and nothing from module
 * scope travels with it.
 *
 * This declaration is what lets `background.ts` import the assembled function with its real
 * types; the value comes from the Vite plugin in `vite.sw.config.ts`.
 */
declare module 'virtual:lbai-extractor' {
	import type { InjectRequest, InjectResult } from '../browser/extract/inject/types'

	export function extractPageInPageContext(request: InjectRequest): InjectResult
}
