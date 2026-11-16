/**
 * Assemble `src/browser/extract/inject/` into the one function that is injected into a tab.
 *
 * Why this exists: `chrome.scripting.executeScript({ func })` serializes a function with
 * `Function.prototype.toString()`, so the injected code must be **self-contained** — a call
 * to a module-scope helper would arrive in the page as a `ReferenceError`. Writing the whole
 * extraction in one function body was how that was guaranteed, at the cost of one 700-line
 * file nobody could test in pieces.
 *
 * So the parts live in modules and are bundled here, at build time, into a single function
 * whose body *contains* the bundle. The modules stay importable and unit-testable; the page
 * still receives one function.
 *
 * Three consumers, one source of truth:
 * - `vite.sw.config.ts` (through `extractorPlugin` below) — what ships;
 * - `dev/bench/vitest.config.ts` and `vitest.config.ts` need nothing, they import the
 *   modules directly;
 * - `dev/pages/replay.mjs` — `extractFunctionSource()`, to run the real thing in a capture.
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const ENTRY = fileURLToPath(new URL('../src/browser/extract/inject/index.ts', import.meta.url))

/** The name rolldown gives the bundle's namespace inside the generated function. */
const BUNDLE_GLOBAL = '__lbaiExtract'

/** What `background.ts` imports. A virtual module keeps no generated file in the tree. */
export const EXTRACTOR_MODULE_ID = 'virtual:lbai-extractor'

let cached

/**
 * The bundled modules as one script: `var __lbaiExtract = (function (exports) { … })({})`.
 *
 * Written as an IIFE rather than ESM on purpose — the text ends up inside a function body,
 * where `import`/`export` would be a syntax error, and Chrome builds that body with the
 * page's own CSP.
 */
export function buildExtractorCode() {
	cached ??= (async () => {
		const bundle = await rolldown({ input: ENTRY, platform: 'browser' })
		try {
			const { output } = await bundle.generate({ format: 'iife', name: BUNDLE_GLOBAL })
			const chunk = output.find((item) => item.type === 'chunk')
			if (!chunk || typeof chunk.code !== 'string') {
				throw new Error('The extractor bundle produced no chunk.')
			}
			return chunk.code
		} finally {
			await bundle.close()
		}
	})()
	return cached
}

/**
 * The injected function, as source text.
 *
 * The bundle goes inside the body, so `toString()` of this function carries every module
 * with it. Nothing from module scope may be referenced here — only what the bundle defines.
 */
export async function extractFunctionSource() {
	const code = await buildExtractorCode()
	return [
		'function extractPageInPageContext(request) {',
		code,
		`return ${BUNDLE_GLOBAL}.extractPageInPageContext(request)`,
		'}',
	].join('\n')
}

/**
 * The Vite plugin that serves the assembled function as `virtual:lbai-extractor`.
 *
 * A virtual module rather than a generated file: a file has to be committed (and then drifts)
 * or generated before every `typecheck` (and then breaks a clean checkout). `scripts/
 * extract-source.d.ts` declares it for TypeScript.
 */
export function extractorPlugin() {
	const resolved = `\0${EXTRACTOR_MODULE_ID}`
	return {
		name: 'lbai-extractor',
		resolveId(source) {
			return source === EXTRACTOR_MODULE_ID ? resolved : null
		},
		async load(id) {
			if (id !== resolved) return null
			return `export ${await extractFunctionSource()}`
		},
	}
}

// `node scripts/extract-source.js --print` writes the assembled function to stdout, which is
// how a test gets the real thing without asking a bundler to run inside the test runner.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	if (!process.argv.includes('--print')) {
		console.error('Usage: node scripts/extract-source.js --print')
		process.exitCode = 1
	} else {
		process.stdout.write(await extractFunctionSource())
	}
}
