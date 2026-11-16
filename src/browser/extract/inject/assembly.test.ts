// @vitest-environment jsdom
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractPageInPageContext } from './index'
import type { InjectRequest, InjectResult } from './types'

/**
 * The build step is part of the extraction, so it is tested as one.
 *
 * The modules are written to be imported, but Chrome never imports them: it receives the
 * function that `scripts/extract-source.js` assembles, and calls it through
 * `Function.prototype.toString()`. A helper left at module scope would pass every other test
 * in this folder and fail in a real tab, which is exactly the mistake this file exists to
 * catch: it runs the *assembled* source, in the same way the browser will.
 */

// A path, not `import.meta.url`: the jsdom environment gives that a served URL, which is not
// a file the build script could be loaded from. The test runner starts at the repo root.
const BUILDER = resolve(process.cwd(), 'scripts', 'extract-source.js')

/**
 * The assembled function, from the same command the build uses.
 *
 * A child process rather than an import: this file runs under the test runner, which loads
 * modules through Vite, and a native bundler does not survive that.
 */
function assembledSource(): string {
	return execFileSync(process.execPath, [BUILDER, '--print'], { encoding: 'utf8' })
}

/** Build the assembled function the way Chrome does: from its own source text. */
function assemble(): (request: InjectRequest) => InjectResult {
	const source = assembledSource()
	// `new Function` is allowed here, and only here: the panel and the worker live under the
	// extension's CSP, and a test does not.
	const factory = new Function(`${source}\nreturn extractPageInPageContext`) as () => (
		request: InjectRequest,
	) => InjectResult
	return factory()
}

function setup(html: string): void {
	document.documentElement.innerHTML = `<head><title>Fixture Title</title></head><body>${html}</body>`
}

describe('the assembled extractor', () => {
	it('is one self-contained function, with no module syntax left in it', () => {
		const source = assembledSource()
		expect(source.startsWith('function extractPageInPageContext(request) {')).toBe(true)
		// Chrome builds this body in the page: `import`/`export` there is a syntax error.
		expect(source).not.toMatch(/^\s*(import|export)\s/m)
	})

	it('survives being serialized, exactly as executeScript sends it', () => {
		const serialized = assemble().toString()
		expect(serialized).toContain('extractPageInPageContext')
		// Nothing is captured from module scope, so a serialized copy must still run.
		setup('<article><h1>Pricing</h1><p>Starter costs 10 EUR.</p></article>')
		const reloaded = new Function(`return (${serialized})`)() as (r: InjectRequest) => InjectResult
		expect(reloaded({ mode: 'page' }).html).toContain('Starter costs 10 EUR.')
	})

	it('produces the same result as the modules do', () => {
		setup(`
			<header role="banner"><a href="/">Site home</a></header>
			<div role="main" style="display: contents">
				<article><h1>Pricing</h1><p>Starter costs 10 EUR.</p><a href="/next">Next</a></article>
			</div>
			<div hidden>gone</div>
			<nav><a href="/nav">Nav</a></nav>
			<footer role="contentinfo">Built with something</footer>
		`)
		// Same page, both entry points. `debug` on, because the report is part of the result.
		expect(assemble()({ mode: 'page', debug: true })).toEqual(
			extractPageInPageContext({ mode: 'page', debug: true }),
		)
	})

	it('reports the same failure as the modules do', () => {
		document.documentElement.removeChild(document.body)
		expect(assemble()({ mode: 'page' })).toEqual(extractPageInPageContext({ mode: 'page' }))
	})
})
