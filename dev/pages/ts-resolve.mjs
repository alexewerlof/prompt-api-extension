/**
 * Node runs this repo's TypeScript directly (type stripping, Node 22.18+), except for one
 * thing: `src/` imports its own modules without an extension (`from '../core/util'`), which
 * the type stripper does not resolve the way a bundler does.
 *
 * This registers a resolve hook that fills the extension in, so a script can import the real
 * modules the extension ships instead of a copy of them. Import this module *before* the
 * first dynamic `import()` of `src/`.
 */
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

const CANDIDATES = ['.ts', '.tsx', '/index.ts', '/index.tsx']

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (/^\.{1,2}\//.test(specifier) && !/\.[a-z]+$/i.test(specifier)) {
			const base = new URL(specifier, context.parentURL)
			for (const extension of CANDIDATES) {
				const candidate = new URL(base.href + extension)
				if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context)
			}
		}
		return nextResolve(specifier, context)
	},
})
