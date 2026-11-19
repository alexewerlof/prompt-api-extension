import assert from 'node:assert/strict'
import { exampleTab, localSettings, waitForPageCount } from '../fixtures.mjs'

export const name = '51-page-files'

/**
 * Adding a page writes a document, not just a record.
 *
 * The record in `pages` is what the prompt reads; the markdown also lands in
 * `~/.local/share/local-browser-ai/pages/<host>-<slug>-<stamp>.md`, and the chat gets `pages/p1`
 * as a symlink into it. Two things follow, and both are why this scenario exists: the model can
 * `head` a range of a page instead of the whole thing, and "remove this page from the chat"
 * unlinks a name rather than deleting the document.
 *
 * Read straight out of IndexedDB: the filesystem *is* storage, and asserting it through the
 * explorer would test the page rather than the write. No model call happens, so no server.
 */
export async function run(ctx) {
	// A page add needs a provider to exist (the panel would otherwise ask for one) but no request
	// is made, so the address never has to answer.
	await ctx.open({ settings: localSettings('http://127.0.0.1:1/v1'), tab: exampleTab })
	const { page } = ctx
	await waitForPageCount(page, 1)

	const state = await page.evaluate(async () => {
		const db = await new Promise((resolve, reject) => {
			const request = indexedDB.open('local-browser-ai')
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const read = (store) =>
			new Promise((resolve, reject) => {
				const request = db.transaction(store, 'readonly').objectStore(store).getAll()
				request.onsuccess = () => resolve(request.result)
				request.onerror = () => reject(request.error)
			})
		const [inodes, dents] = await Promise.all([read('inodes'), read('dents')])
		db.close()

		return {
			documents: inodes
				.filter((inode) => inode.kind === 'file' && (inode.text ?? '').startsWith('---\n'))
				.map((inode) => ({ owner: inode.owner, mode: inode.mode, text: inode.text })),
			symlinks: dents
				.filter((dent) => dent.type === 'symlink')
				.map((dent) => ({ name: dent.name, target: dent.target })),
		}
	})

	// The profile is shared with the scenarios that ran before this one, so the library may already
	// hold captures of this page and older chats their own handles. What has to hold is that a
	// document exists for this URL and that some chat reaches one through a handle.
	const documents = state.documents.filter((entry) => entry.text.includes('url: https://example.com/pricing'))
	assert.ok(documents.length >= 1, 'a captured page becomes a document')

	// Another scenario captures the same page a second time with revised prices, so the profile can
	// hold both versions — and `getAll` returns inodes in key order, not capture order. The document
	// this test is about is the one carrying the shim's own text.
	const document = documents.find((entry) => entry.text.includes('The Teams plan costs 25 EUR per month per seat'))
	assert.ok(document, 'a captured page becomes a document whose body is its markdown')

	assert.equal(document.owner, 'user', 'a capture is the user’s action, not the model’s')
	assert.equal(document.mode, 0o640, 'a document, not an executable')

	const [frontmatter, ...body] = document.text.split('\n---\n')
	assert.match(frontmatter, /^---\nurl: https:\/\/example\.com\/pricing/, 'the URL is in the frontmatter')
	assert.match(frontmatter, /title: Example Pricing/, 'so is the title')
	assert.match(frontmatter, /page: p\d+/, 'and the handle it was given')
	assert.match(body.join('\n---\n'), /The Teams plan costs 25 EUR per month per seat/, 'the markdown is the body')

	const handle = state.symlinks.find(
		(entry) =>
			/^p\d+$/.test(entry.name) &&
			/^\/home\/user\/\.local\/share\/local-browser-ai\/pages\/example-com-pricing-\d{8}-\d{6}\.md$/.test(
				entry.target,
			),
	)
	assert.ok(handle, 'the chat reaches the capture through a handle that points into the page library')
}
