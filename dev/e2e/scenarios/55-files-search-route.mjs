import assert from 'node:assert/strict'

export const name = '55-files-search-route'

/**
 * The file explorer's search box, and the URL as its route.
 *
 * Two promises, and they meet in the same place. A search runs **inside** the directory the tree
 * is showing, its hits replace the middle pane, and a folder in them opens while a file in them
 * only opens the third pane. The open entry is the fragment (`#/etc`, `#/etc/passwd`), so a
 * reload and Back/Forward land on the same pair of panes, and the path in the terminal's prompt
 * can never name a directory the listing is not in.
 *
 * The directory a pane is listing is not printed twice: the listing has no heading, and the
 * prompt's crumbs are the one place the place is named. So a directory is read off the prompt, a
 * count off the results heading, and a file off the file pane's own heading.
 */
export async function run(ctx) {
	await ctx.openPage({}, '/files.html#/etc')
	const { page } = ctx
	// The explorer is a desktop page: its three columns need the width, and at the panel's 520px
	// the grid overflows and a click lands on whatever is left of the target.
	await page.setViewportSize({ width: 1280, height: 900 })
	// `.files` is on the loading placeholder too, so the wait names a pane only the real shell has.
	await page.waitForSelector('.files__panes .files__pane--tree')

	const hash = () => page.evaluate(() => location.hash)

	/** The directory on screen, as the prompt spells it: `/`, `home` and `user` are one path. */
	const promptPath = () =>
		page.evaluate(() => {
			const crumbs = document.querySelector('.terminal__head .path-crumbs')
			if (!crumbs) return null
			const names = [...crumbs.querySelectorAll('.path-crumbs__link, .path-crumbs__current')].map(
				(node) => node.textContent,
			)
			return names.length === 0 ? '/' : `/${names.join('/')}`
		})

	/** The results heading: the count, because the scope is named by the prompt. */
	const resultsHead = () => page.locator('.files__pane:nth-child(2) .files__pane-head').textContent()
	const listingHeadCount = () => page.locator('.files__pane:nth-child(2) .files__pane-head').count()

	/** The file pane's heading, which is the open file's name and the copy action beside it. */
	const contentsPath = () => page.locator('.files__pane:nth-child(3) .files__pane-head__path').textContent()
	const contentsPaneCount = () => page.locator('.files__pane--contents').count()
	const search = page.locator('.files__search input')
	const selectedRow = page.locator('.tree .nav-row--selected .tree__label')

	const waitForHash = (want) => ctx.waitFor((value) => location.hash === value, want)
	const waitForPrompt = (want) =>
		ctx.waitFor((value) => {
			const crumbs = document.querySelector('.terminal__head .path-crumbs')
			if (!crumbs) return false
			const names = [...crumbs.querySelectorAll('.path-crumbs__link, .path-crumbs__current')].map(
				(node) => node.textContent,
			)
			return (names.length === 0 ? '/' : `/${names.join('/')}`) === value
		}, want)
	const waitForResults = (want) =>
		ctx.waitFor((value) => {
			const head = document.querySelector('.files__pane:nth-child(2) .files__pane-head')
			return head?.textContent === value
		}, want)
	/** Wait for the file pane to name this file — no heading at all means no file open. */
	const waitForContents = (want) =>
		ctx.waitFor((value) => {
			const head = document.querySelector('.files__pane:nth-child(3) .files__pane-head__path')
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
	assert.equal(await promptPath(), '/etc')
	assert.equal(await listingHeadCount(), 0, 'a listing needs no heading: the prompt names the place')
	// No file, no file pane: the listing takes the room it would have spent saying nothing.
	assert.equal(await contentsPaneCount(), 0, 'the file pane is only mounted with a file')
	assert.equal(await selectedRow.getAttribute('title'), '/etc')
	const names = await page.locator('.files__pane:nth-child(2) tbody .listing__name span').allTextContents()
	assert.ok(names.includes('passwd'))
	assert.ok(names.includes('group'))

	// ---- a search replaces the listing ----------------------------------------------------
	await search.fill('PASS*')
	await waitForResult('passwd')
	assert.equal(await resultsHead(), '1 match')
	// A wildcard is a whole-name pattern, so `PASS*` is case-insensitive `passwd` and nothing else.
	const hits = await page.locator('.files__pane:nth-child(2) tbody .listing__name span').allTextContents()
	assert.deepEqual(hits, ['passwd'])
	// The scope is the tree's directory, not the whole tree.
	assert.equal(await selectedRow.getAttribute('title'), '/etc')

	// A file in the results opens the third pane, and the results stay: the user is comparing.
	await page.locator('.files__pane:nth-child(2) tbody .listing__name', { hasText: 'passwd' }).click()
	await waitForHash('#/etc/passwd')
	await waitForContents('passwd')
	assert.equal(await search.inputValue(), 'PASS*')
	assert.equal(await resultsHead(), '1 match')
	// The heading is the file's name and the action that copies it — one row, no path, no size.
	assert.equal(await contentsPath(), 'passwd')
	assert.equal(await page.locator('.files__pane:nth-child(3) .files__pane-head').getAttribute('title'), '/etc/passwd')
	assert.equal(await page.locator('.files__pane:nth-child(3) .files__pane-head__action').textContent(), 'Copy')
	// `lm` is an ordinary account, and the file that says so is the one being read.
	assert.match(await page.locator('.files__pane:nth-child(3) .code-block').textContent(), /lm:x:1001:1000:/)
	// The tree follows the file's directory, not the file.
	assert.equal(await selectedRow.getAttribute('title'), '/etc')

	// ---- reload restores the pair ---------------------------------------------------------
	await page.reload()
	await page.waitForSelector('.files__panes .files__pane--tree')
	assert.equal(await hash(), '#/etc/passwd')
	assert.equal(await contentsPath(), 'passwd')
	// The file route names its own directory, so the prompt is in it — without a search, which
	// the URL never carried.
	assert.equal(await promptPath(), '/etc')
	assert.equal(await listingHeadCount(), 0, 'the search ended with the reload')
	assert.equal(await search.inputValue(), '')
	assert.match(await page.locator('.files__pane:nth-child(3) .code-block').textContent(), /lm:x:1001:1000:/)

	// ---- Back and Forward walk the places visited ------------------------------------------
	await page.evaluate(() => history.back())
	await waitForHash('#/etc')
	await waitForPrompt('/etc')
	// Back to the directory, and the pane that showed the file is gone with it.
	assert.equal(await contentsPaneCount(), 0)
	assert.equal(await page.locator('.files__pane--contents .code-block').count(), 0)

	await page.evaluate(() => history.forward())
	await waitForHash('#/etc/passwd')
	await waitForContents('passwd')

	// ---- a folder result opens, and ends the search ---------------------------------------
	// The root is a route like any other; there is no crumb for it, because the slashes are
	// punctuation rather than targets, so a place is reached by its fragment.
	await page.evaluate(() => {
		location.hash = '#/'
	})
	await waitForHash('#/')
	await waitForPrompt('/')
	await search.fill('home')
	await waitForResult('home')
	await page.locator('.files__pane:nth-child(2) tbody .listing__name', { hasText: 'home' }).click()
	await waitForHash('#/home')
	await waitForPrompt('/home')
	// The query is cleared with the scope it was pointing at.
	assert.equal(await search.inputValue(), '')
	assert.deepEqual(await page.locator('.files__pane:nth-child(2) tbody .listing__name span').allTextContents(), [
		'user',
	])

	// ---- a listing row and a tree row are the same route -----------------------------------
	await page.locator('.files__pane:nth-child(2) tbody .listing__name', { hasText: 'user' }).click()
	await waitForHash('#/home/user')
	await waitForPrompt('/home/user')
	assert.equal(await selectedRow.getAttribute('title'), '/home/user')

	await page.locator('.tree .tree__label', { hasText: 'Documents' }).click()
	await waitForHash('#/home/user/Documents')
	await waitForPrompt('/home/user/Documents')
	assert.equal(await selectedRow.getAttribute('title'), '/home/user/Documents')
	// The prompt is the path itself: the slashes are punctuation and the names are the links,
	// so `/home/user/Documents` offers `home` and `user` and ends on the folder on screen.
	assert.equal(await page.locator('.path-crumbs__current').textContent(), 'Documents')
	assert.deepEqual(
		await page.locator('.path-crumbs__link').allTextContents(),
		['home', 'user'],
		'only the folders above the one on screen are links',
	)

	// A link is a place, so clicking one navigates and leaves a history entry: `user` is the
	// folder one level up, whether or not the tree has it open.
	await page.locator('.path-crumbs__link[title="Open /home/user"]').click()
	await waitForHash('#/home/user')
	await waitForPrompt('/home/user')

	// …so Back returns to the folder the link was clicked in, and Back again to the one before.
	await page.evaluate(() => history.back())
	await waitForHash('#/home/user/Documents')
	await waitForPrompt('/home/user/Documents')
	await page.evaluate(() => history.back())
	await waitForHash('#/home/user')
	await waitForPrompt('/home/user')

	// ---- a search with nothing in it says so ----------------------------------------------
	await search.fill('passwd')
	await ctx.waitFor(() => {
		const empty = document.querySelector('.files__pane:nth-child(2) .empty-text')
		return empty?.textContent === 'No matches for “passwd”.'
	})
	await waitForResults('No matches')
	// The scope is still the prompt's, so an empty result does not have to repeat it.
	assert.equal(await promptPath(), '/home/user')

	// Escape empties the box before it blurs, which is the undo a search box owes the user.
	await search.press('Escape')
	await ctx.waitFor(() => !document.querySelector('.files__pane:nth-child(2) .files__pane-head'))
	assert.equal(await search.inputValue(), '')
}
