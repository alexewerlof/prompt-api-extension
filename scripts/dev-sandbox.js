/**
 * The dev sandbox: the e2e harness's `chrome` shim, injected into the dev server's pages.
 *
 * A page outside the extension has no `chrome.runtime.id` and nothing to send a request to, so
 * page capture is unavailable and the panel says so (`PAGE_CAPTURE_UNAVAILABLE`). That is the
 * shipped behaviour and it stays reachable — but it makes the one loop worth having impossible:
 * reading a page, adding it to a chat and watching what the model does with it.
 *
 * `dev/web/sandbox.mjs` closes that gap by calling `chromeShim()` from `dev/e2e/chrome-shim.mjs`
 * before the app boots. This plugin is the other half: it puts the module in the document and
 * hands it the endpoint to seed, so nothing in `src/` knows a sandbox exists.
 *
 * **Dev server only.** It is wired in `scripts/dev.js`, not `vite.config.ts`, because a build
 * must never carry it: an extension page gets `chrome` from the browser and a shim would shadow
 * it. `npm run serve` (the e2e suite's static server) does not use it either — the suite injects
 * the shim itself, per scenario, with its own config.
 *
 * `LB_AI_SANDBOX=0` turns it off, which is how the honest "no extension" panel is inspected.
 *
 * The provider comes from `LB_AI_ENDPOINT`, `LB_AI_MODEL`, `LB_AI_API_KEY`, `LB_AI_HEADERS` and
 * `LB_AI_CONTEXT_WINDOW` — from a local `.env` or from the shell (see `dev-env.js`). With no
 * endpoint nothing is seeded, and the endpoint is typed into Settings once.
 */
import { readDevEnv } from './dev-env.js'

/** The sandbox module, as the dev server serves it: a deferred module, so it runs before `main.tsx`. */
const SANDBOX_MODULE = '/dev/web/sandbox.mjs'

/** A header row is `{ name: value }` as JSON; anything else is ignored rather than guessed at. */
function readHeaders(raw) {
	if (!raw) return null
	try {
		const parsed = JSON.parse(raw)
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
		const entries = Object.entries(parsed).filter(([, value]) => typeof value === 'string')
		return entries.length > 0 ? Object.fromEntries(entries) : null
	} catch {
		// Never echo the value: it is a credential holder more often than not.
		console.warn('[lbai] LB_AI_HEADERS is not a JSON object of strings; ignored.')
		return null
	}
}

/**
 * What the sandbox needs, as a plain object in the document.
 *
 * Absent values are `null` rather than `''`, because "no endpoint was given" and "the endpoint is
 * the empty string" are different answers and the sandbox seeds only on the first.
 */
export function devSandboxConfig(env = {}) {
	const size = Number(env.LB_AI_CONTEXT_WINDOW)
	return {
		endpoint: env.LB_AI_ENDPOINT || null,
		model: env.LB_AI_MODEL || null,
		apiKey: env.LB_AI_API_KEY || '',
		headers: readHeaders(env.LB_AI_HEADERS),
		contextWindow: Number.isFinite(size) && size > 0 ? Math.floor(size) : null,
	}
}

/** Pages the sandbox is not for. The gallery is the kit's visual reference: no model, no state. */
const SKIP_PATHS = ['/ui.html']

/**
 * The dev-only injection.
 *
 * Two tags, both in the head: the classic one runs while the document is parsed, and a module
 * script is deferred until parsing is done, so `window.__LB_AI_DEV__` exists before
 * `sandbox.mjs` evaluates no matter which order Vite emits them in.
 *
 * The environment is read **per request**, not once at start: Vite watches the `.env` files and
 * restarts the server when one changes, but the plugin instance survives that restart, so a
 * value captured in the closure would go stale exactly when someone edits the file and expects
 * the edit to take effect. `readDevEnv` is a few file reads on a page load.
 */
export function devSandboxPlugin(root) {
	return {
		name: 'lbai-dev-sandbox',
		transformIndexHtml(html, context) {
			const env = readDevEnv(root)
			if (env.LB_AI_SANDBOX === '0') return html
			if (SKIP_PATHS.some((path) => context.path.endsWith(path))) return html
			return {
				html,
				tags: [
					{
						tag: 'script',
						children: `window.__LB_AI_DEV__=${JSON.stringify(devSandboxConfig(env))}`,
						injectTo: 'head-prepend',
					},
					{
						tag: 'script',
						attrs: { type: 'module', src: SANDBOX_MODULE },
						injectTo: 'head-prepend',
					},
				],
			}
		},
	}
}
