/**
 * Assemble the code that is injected into a tab into functions a worker can call.
 *
 * Why this exists: `chrome.scripting.executeScript({ func })` serializes a function with
 * `Function.prototype.toString()`, so the injected code must be **self-contained** — a call
 * to a module-scope helper would arrive in the page as a `ReferenceError`. Writing each one
 * in a single function body was how that was guaranteed, at the cost of a 700-line file
 * nobody could test in pieces.
 *
 * So the parts live in modules and are bundled here, at build time, into single functions
 * whose bodies *contain* the bundle. The modules stay importable and unit-testable; the page
 * still receives one function each time.
 *
 * Two entries, one machinery:
 * - `src/browser/extract/inject/` → `extractPageInPageContext(request)`, a hit-and-run read;
 * - `src/browser/live/` → `installLiveBridge()`, the listener that stays in the document and
 *   answers with that same extraction when the chat asks for the page as it is now. It
 *   imports the extractor, so the live bundle carries the read it needs and a live read
 *   never injects anything a second time.
 *
 * Consumers of the source:
 * - `vite.sw.config.ts` (through the plugin below) — what ships;
 * - `dev/bench/vitest.config.ts` and `vitest.config.ts` need nothing, they import the
 *   modules directly;
 * - `dev/pages/replay.mjs` — `extractFunctionSource()`, to run the real thing in a capture.
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const EXTRACT_ENTRY = fileURLToPath(new URL('../src/browser/extract/inject/index.ts', import.meta.url))
const LIVE_ENTRY = fileURLToPath(new URL('../src/browser/live/index.ts', import.meta.url))

/** What `background.ts` imports. Virtual modules keep no generated file in the tree. */
export const EXTRACTOR_MODULE_ID = 'virtual:lbai-extractor'
export const LIVE_MODULE_ID = 'virtual:lbai-live'

/** One promise per entry: a bundle is built once per process, however many callers ask. */
const bundles = new Map()

/**
 * One entry as a script: `var __lbaiX = (function (exports) { … })({})`.
 *
 * Written as an IIFE rather than ESM on purpose — the text ends up inside a function body,
 * where `import`/`export` would be a syntax error, and Chrome builds that body with the
 * page's own CSP.
 */
function bundleCode(entry, namespace) {
	let pending = bundles.get(entry)
	if (!pending) {
		pending = (async () => {
			const bundle = await rolldown({ input: entry, platform: 'browser' })
			try {
				const { output } = await bundle.generate({ format: 'iife', name: namespace })
				const chunk = output.find((item) => item.type === 'chunk')
				if (!chunk || typeof chunk.code !== 'string') {
					throw new Error(`The ${namespace} bundle produced no chunk.`)
				}
				return chunk.code
			} finally {
				await bundle.close()
			}
		})()
		bundles.set(entry, pending)
	}
	return pending
}

/** The bundled extractor, for a caller that wants to run the same code outside a build. */
export function buildExtractorCode() {
	return bundleCode(EXTRACT_ENTRY, '__lbaiExtract')
}

/**
 * The injected functions, as source text.
 *
 * The bundle goes inside the body, so `toString()` of either function carries every module
 * with it. Nothing from module scope may be referenced here — only what the bundle defines.
 */
export async function extractFunctionSource() {
	const code = await buildExtractorCode()
	return [
		'function extractPageInPageContext(request) {',
		code,
		'return __lbaiExtract.extractPageInPageContext(request)',
		'}',
	].join('\n')
}

export async function liveFunctionSource() {
	const code = await bundleCode(LIVE_ENTRY, '__lbaiLive')
	return ['function installLiveBridge() {', code, 'return __lbaiLive.installLiveBridge()', '}'].join('\n')
}

/**
 * The Vite plugin that serves the assembled functions as virtual modules.
 *
 * A virtual module rather than a generated file: a file has to be committed (and then drifts)
 * or generated before every `typecheck` (and then breaks a clean checkout). `src/types/
 * extractor.d.ts` and `src/types/live.d.ts` declare them for TypeScript.
 */
export function extractorPlugin() {
	const virtual = new Map([
		[EXTRACTOR_MODULE_ID, `\0${EXTRACTOR_MODULE_ID}`],
		[LIVE_MODULE_ID, `\0${LIVE_MODULE_ID}`],
	])
	const sources = new Map([
		[virtual.get(EXTRACTOR_MODULE_ID), extractFunctionSource],
		[virtual.get(LIVE_MODULE_ID), liveFunctionSource],
	])
	return {
		name: 'lbai-injected',
		resolveId(source) {
			return virtual.get(source) ?? null
		},
		async load(id) {
			const build = sources.get(id)
			return build ? `export ${await build()}` : null
		},
	}
}

// `node scripts/extract-source.js --print` writes the assembled functions to stdout, which is
// how a test gets the real thing without asking a bundler to run inside the test runner.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	if (!process.argv.includes('--print')) {
		console.error('Usage: node scripts/extract-source.js --print')
		process.exitCode = 1
	} else {
		process.stdout.write(await extractFunctionSource())
		process.stdout.write(`\n\n${await liveFunctionSource()}`)
	}
}
