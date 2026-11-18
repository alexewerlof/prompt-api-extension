import assert from 'node:assert/strict'

export const name = '55-files-search-route'

/**
 * The file explorer's search box, and the URL as its route.
 *
 * Two promises, and they meet in the same place. A search runs **inside** the directory the tree
 * is showing, its hits replace the middle pane, and a folder in them opens while a file in them
 * only opens the third pane. The open entry is the fragment (`#/etc`, `#/etc/passwd`), so a
 * reload and Back/Forward land on the same pair of panes, and the breadcrumb can never name a
 * directory the listing is not in.
 */
export async function run(ctx) {
	await ctx.openPage({}, '/files.html#/etc')
	const { page } = ctx
	await page.waitForSelector('.files')

	const hash = () => page.evaluate(() => location.hash)
	/** The middle pane's heading: the directory, or the scope of a search with its count. */
	const middleHead = () => page.locator('.files__pane:nth-child(2) .files__pane-head').textContent()
	const contentsHead = () => page.locator('.files__pane:nth-child(3) .files__pane-head').textContent()
	const search = page.locator('.files__search input')
	const selectedRow = page.locator('.tree .nav-row--selected .tree__label')

	const waitForHash = (want) => ctx.waitFor((value) => location.hash === value, want)
	const waitForMiddle = (want) =>
		ctx.waitFor((value) => {
			const head = document.querySelector('.files__pane:nth-child(2) .files__pane-head')
			return head?.textContent === value
		}, want)
	const waitForResult = (wanted) =>
		ctx.waitFor((name) => {
			const rows = [...document.querySelectorAll('.files__pane:nth-child(2) tbody tr')]
			return rows.some((row) => row.querySelector('.listing__name span')?.textContent === name)
		}, wanted)

	// ---- the route is the URL -------------------------------------------------------------
	// A link to a directory opens on that directory, and the fragment is already canonical.
	assert.equal(await hash(), '#/etc')
	assert.equal(await middleHead(), '/etc')
	assert.equal(await selectedRow.getAttribute('title'), '/etc')
	const names = await page.locator('.files__pane:nth-child(2) tbody .listing__name span').allTextContents()
	assert.ok(names.includes('passwd'))
	assert.ok(names.includes('group'))

	// ---- a search replaces the listing ----------------------------------------------------
	await search.fill('PASS*')
	await waitForResult('passwd')
	assert.equal(await middleHead(), '/etc · 1 match')
	// A wildcard is a whole-name pattern, so `PASS*` is case-insensitive `passwd` and nothing else.
	const hits = await page.locator('.files__pane:nth-child(2) tbody .listing__name span').allTextContents()
	assert.deepEqual(hits, ['passwd'])
	// The scope is the tree's directory, not the whole tree.
	assert.equal(await selectedRow.getAttribute('title'), '/etc')

	// A file in the results opens the third pane, and the results stay: the user is comparing.
	await page.locator('.files__pane:nth-child(2) tbody .listing__name', { hasText: 'passwd' }).click()
	await waitForHash('#/etc/passwd')
	await ctx.waitFor(
		() => document.querySelector('.files__pane:nth-child(3) .files__pane-head')?.textContent === '/etc/passwd',
	)
	assert.equal(await search.inputValue(), 'PASS*')
	assert.equal(await middleHead(), '/etc · 1 match')
	// `lm` is an ordinary account, and the file that says so is the one being read.
	assert.match(await page.locator('.files__pane:nth-child(3) .code-block').textContent(), /lm:x:1001:1000:/)
	// The tree follows the file's directory, not the file.
	assert.equal(await selectedRow.getAttribute('title'), '/etc')

	// ---- reload restores the pair ---------------------------------------------------------
	await page.reload()
	await page.waitForSelector('.files')
	assert.equal(await hash(), '#/etc/passwd')
	assert.equal(await contentsHead(), '/etc/passwd')
	// The file route names its own directory, so the middle pane lists it — without a search,
	// which the URL never carried.
	assert.equal(await middleHead(), '/etc')
	assert.equal(await search.inputValue(), '')
	assert.match(await page.locator('.files__pane:nth-child(3) .code-block').textContent(), /lm:x:1001:1000:/)

	// ---- Back and Forward walk the places visited ------------------------------------------
	await page.evaluate(() => history.back())
	await waitForHash('#/etc')
	await waitForMiddle('/etc')
	assert.equal(await contentsHead(), 'Contents')
	assert.equal(await page.locator('.files__pane:nth-child(3) .code-block').count(), 0)

	await page.evaluate(() => history.forward())
	await waitForHash('#/etc/passwd')
	await ctx.waitFor(
		() => document.querySelector('.files__pane:nth-child(3) .files__pane-head')?.textContent === '/etc/passwd',
	)

	// ---- a folder result opens, and ends the search ---------------------------------------
	await page.locator('.breadcrumb__crumb').first().click()
	await waitForHash('#/')
	await waitForMiddle('/')
	await search.fill('home')
	await waitForResult('home')
	await page.locator('.files__pane:nth-child(2) tbody .listing__name', { hasText: 'home' }).click()
	await waitForHash('#/home')
	await waitForMiddle('/home')
	// The query is cleared with the scope it was pointing at.
	assert.equal(await search.inputValue(), '')
	assert.deepEqual(await page.locator('.files__pane:nth-child(2) tbody .listing__name span').allTextContents(), [
		'user',
	])

	// ---- a listing row and a tree row are the same route -----------------------------------
	await page.locator('.files__pane:nth-child(2) tbody .listing__name', { hasText: 'user' }).click()
	await waitForHash('#/home/user')
	await waitForMiddle('/home/user')
	assert.equal(await selectedRow.getAttribute('title'), '/home/user')

	await page.locator('.tree .tree__label', { hasText: 'Documents' }).click()
	await waitForHash('#/home/user/Documents')
	await waitForMiddle('/home/user/Documents')
	assert.equal(await selectedRow.getAttribute('title'), '/home/user/Documents')
	assert.equal(await page.locator('.breadcrumb__crumb--current').textContent(), 'Documents')

	await page.evaluate(() => history.back())
	await waitForHash('#/home/user')
	await waitForMiddle('/home/user')

	// ---- a search with nothing in it says so ----------------------------------------------
	await search.fill('passwd')
	await ctx.waitFor(() => {
		const empty = document.querySelector('.files__pane:nth-child(2) .empty-text')
		return empty?.textContent === 'No matches for “passwd”.'
	})
	assert.equal(await middleHead(), '/home/user · No matches')

	// Escape empties the box before it blurs, which is the undo a search box owes the user.
	await search.press('Escape')
	await waitForMiddle('/home/user')
	assert.equal(await search.inputValue(), '')
}
