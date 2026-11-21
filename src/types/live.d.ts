/**
 * The live page bridge, as `src/browser/background.ts` imports it.
 *
 * Authored in `src/browser/live/` and assembled into one self-contained function at build
 * time by `scripts/extract-source.js`, because `chrome.scripting.executeScript({ func })`
 * serializes the function and nothing from module scope travels with it. The value comes
 * from the Vite plugin in `vite.sw.config.ts`.
 */
declare module 'virtual:lbai-live' {
	import type { LivePing } from '../browser/live/messages'

	export function installLiveBridge(): LivePing
}
