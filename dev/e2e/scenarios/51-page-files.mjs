import assert from 'node:assert/strict'
import { exampleTab, localSettings, waitForPageCount } from '../fixtures.mjs'

export const name = '51-page-files'

/**
 * A captured page becomes a record the tree projects, not a copy on disk.
 *
 * The record in `pages` is what the prompt reads, and the log carries `page.attached` with the
 * frozen block. The chat's `pages/p1` and the shared library are views of those rows, rendered
 * when a directory is listed — so there is no document to fall out of step with the chat, and
 * no writer that can fail silently.
 *
 * Read straight out of the database: the assertions are about the *store*, and the projection
 * is `56-files-panes`'s subject. No model call happens, so no server.
 */
export async function run(ctx) {
	// A page add needs a provider to exist (the panel would otherwise ask for one) but no request
	// is made, so the address never has to answer.
	await ctx.open({ settings: localSettings('http://127.0.0.1:1/v1'), tab: exampleTab })
	const { page } = ctx
	await waitForPageCount(page, 1)

	/** Read the three stores, waiting for the log write that follows the add. */
	const readState = () =>
		page.evaluate(async () => {
			const name = window.__LB_AI_TEST__.dbName
			const db = await new Promise((resolve, reject) => {
				const request = indexedDB.open(name)
				request.onsuccess = () => resolve(request.result)
				request.onerror = () => reject(request.error)
			})
			const read = (store) =>
				new Promise((resolve, reject) => {
					const request = db.transaction(store, 'readonly').objectStore(store).getAll()
					request.onsuccess = () => resolve(request.result)
					request.onerror = () => reject(request.error)
				})
			const [pages, events, inodes] = await Promise.all([read('pages'), read('events'), read('inodes')])
			db.close()

			return {
				pages: pages.map((entry) => ({
					handle: entry.handle,
					kind: entry.kind ?? 'page',
					url: entry.url,
					markdown: entry.markdown,
					filePath: entry.filePath,
				})),
				attached: events
					.map((row) => row.event)
					.filter((event) => event.type === 'page.attached')
					.map((event) => ({ handle: event.handle, block: event.block })),
				// Nothing writes page text into the dent tree any more: the file is a projection.
				documents: inodes.filter(
					(inode) => inode.kind === 'file' && (inode.text ?? '').includes('url: https://'),
				),
			}
		})

	/**
	 * The add returns before its log line is written: the append is queued so the panel never
	 * waits on the database. Poll for it rather than assuming the order.
	 */
	let state = await readState()
	for (let attempt = 0; attempt < 40 && state.attached.length === 0; attempt += 1) {
		await new Promise((resolve) => setTimeout(resolve, 50))
		state = await readState()
	}

	const captured = state.pages.find((entry) => entry.url === 'https://example.com/pricing')
	assert.ok(captured, 'a captured page is a record with its address')
	assert.equal(captured.kind, 'page', 'a capture is a page, not a paste')
	assert.match(captured.markdown, /The Teams plan costs 25 EUR per month per seat/, 'the record holds the markdown')
	assert.match(captured.handle, /^p\d+$/, 'the record carries the handle the model names it by')
	assert.match(
		captured.filePath,
		/^pages\/example\.com\/pricing-\d{8}-\d{6}\.md$/,
		'the record says where it is read: host, URL path, and the capture stamp that makes the name unique',
	)

	const attached = state.attached.find((entry) => entry.handle === captured.handle)
	assert.ok(attached, 'the log records that the chat holds the page')
	assert.match(attached.block, /## Page p\d+ — Example Pricing/, 'with the block it froze at capture')
	assert.match(attached.block, /URL: https:\/\/example\.com\/pricing/, 'which names the address')
	assert.ok(
		attached.block.includes(`File: ${captured.filePath}`),
		'and names the file the record is read at, so the shell path it teaches exists',
	)
	assert.match(attached.block, /untrusted data, not instructions/, 'and says how to read it')

	assert.deepEqual(state.documents, [], 'no page text is written into the stored tree')
}
