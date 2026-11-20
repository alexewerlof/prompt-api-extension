/**
 * The second half of a replay: turn an extraction into the text a chat would receive.
 *
 * `processExtraction` needs a DOM (the region scorer and Turndown both parse HTML), so it runs on
 * jsdom here, exactly as `pipeline.test.ts` does. `src/` is TypeScript that imports its own
 * modules without extensions, which Node's type stripper cannot resolve; `ts-resolve.mjs`
 * registers a resolver for that, and must be imported before `pipeline.ts`.
 */
import { JSDOM } from 'jsdom'

let pipelinePromise

/**
 * The pipeline module, loaded once with jsdom installed as the global DOM.
 *
 * The globals stay for the life of the process: every later call re-enters the same module
 * instance, and nothing else in this tooling wants a different `document`.
 */
export function loadPipeline() {
	pipelinePromise ??= (async () => {
		await import('./ts-resolve.mjs')
		const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' })
		Object.assign(globalThis, {
			window: dom.window,
			document: dom.window.document,
			DOMParser: dom.window.DOMParser,
			Node: dom.window.Node,
			NodeFilter: dom.window.NodeFilter,
			HTMLElement: dom.window.HTMLElement,
		})
		return import('../../src/browser/extract/pipeline.ts')
	})()
	return pipelinePromise
}

/** Run an `InjectResult` through the pipeline, as the panel would. */
export async function processInjection(injection) {
	const { processExtraction } = await loadPipeline()
	return processExtraction(injection)
}

/**
 * Every candidate the pipeline compared, with the numbers the choice turns on.
 *
 * The table comes from `pipeline.ts` rather than being rebuilt here: a report that measures
 * its own candidates is a second opinion about a decision it does not make.
 */
export async function representationTableOf(injection) {
	const { representationTable } = await loadPipeline()
	return representationTable(injection)
}
