import assert from 'node:assert/strict'

export const name = '57-listing-sort'

/**
 * The file listing's headings sort it.
 *
 * `ls -l`'s column order is the one a listing opens in, and it is not the only one a user wants:
 * finding the biggest file, or the one just written, is a read of one column. So every heading
 * that names a fact is a button, `aria-sort` says which column is in use and which end of it
 * comes first, and the pair is one state — a click always does what the arrow beside it says.
 *
 * The ordering is checked against the rendered cells rather than a fixture, because the page
 * reads the stored tree and this scenario should not care what is in it.
 */
export async function run(ctx) {
	await ctx.openPage({}, '/files.html#/proc')
	const { page } = ctx
	// The explorer is a desktop page: its three columns need the width.
	await page.setViewportSize({ width: 1280, height: 900 })
	await page.waitForSelector('.files__panes .files__pane--tree')
	await page.waitForSelector('.files__pane--listing tbody tr')

	const head = (label) =>
		page.locator('.files__pane--listing thead th', { has: page.locator('.table__sort', { hasText: label }) })

	/**
	 * The state of every sortable heading, and the rows as the cells spell them.
	 *
	 * Sizes come back as bytes (`964 B` → 964) so they can be compared as numbers, and stamps
	 * stay as text because the listing prints them in a shape that sorts.
	 */
	const read = () =>
		page.evaluate(() => {
			const cells = [...document.querySelectorAll('.files__pane--listing thead th')]
			const rows = [...document.querySelectorAll('.files__pane--listing tbody tr')].map((row) => {
				const values = [...row.querySelectorAll('td')].map((cell) => cell.textContent.trim())
				return {
					name: row.querySelector('.listing__name span')?.textContent ?? '',
					mode: values[1],
					owner: values[2],
					size: values[3],
					mtime: values[4],
				}
			})
			const units = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 }
			const bytes = (text) => {
				const match = /^([\d.]+)\s*(B|K|M|G)$/.exec(text)
				return match ? Number.parseFloat(match[1]) * units[match[2]] : null
			}
			return {
				sorts: cells.map((cell) => ({ label: cell.textContent.trim(), sort: cell.getAttribute('aria-sort') })),
				rows: rows.map((row) => ({ ...row, bytes: bytes(row.size) })),
			}
		})

	const active = (sorts) => sorts.filter((entry) => entry.sort && entry.sort !== 'none')
	const message = (want, rows, key) => `${key} should be ${want}: ${rows.map((row) => row[key]).join(', ')}`

	/** `-` is "no time of its own", so it sorts with the oldest — and it is below the digits. */
	const ascending = (values) => values.every((value, index) => index === 0 || values[index - 1] <= value)

	// ---- the column in use, and only it ---------------------------------------------------
	const opening = await read()
	assert.ok(opening.rows.length > 1, 'the fixture directory must have more than one entry')
	assert.deepEqual(active(opening.sorts), [{ label: 'Name', sort: 'ascending' }], 'a listing opens in name order')
	assert.deepEqual(
		opening.rows.map((row) => row.name),
		[...opening.rows.map((row) => row.name)].sort(),
		'and the rows are in it',
	)

	// ---- a new column opens ascending, and a second click turns it around ------------------
	await head('Size').locator('.table__sort').click()
	const bySize = await read()
	assert.deepEqual(active(bySize.sorts), [{ label: 'Size', sort: 'ascending' }], 'Size takes the sort')
	assert.ok(ascending(bySize.rows.map((row) => row.bytes)), message('ascending', bySize.rows, 'bytes'))

	await head('Size').locator('.table__sort').click()
	const bySizeDesc = await read()
	assert.deepEqual(active(bySizeDesc.sorts), [{ label: 'Size', sort: 'descending' }], 'the same column turns around')
	assert.ok(
		ascending([...bySizeDesc.rows.map((row) => row.bytes)].reverse()),
		message('descending', bySizeDesc.rows, 'bytes'),
	)

	// ---- every fact column, not just the two the fixture makes obvious --------------------
	await head('Modified').locator('.table__sort').click()
	const byTime = await read()
	assert.deepEqual(active(byTime.sorts), [{ label: 'Modified', sort: 'ascending' }], 'Modified takes the sort')
	assert.ok(ascending(byTime.rows.map((row) => row.mtime)), message('ascending', byTime.rows, 'mtime'))

	await head('Owner').locator('.table__sort').click()
	const byOwner = await read()
	assert.deepEqual(active(byOwner.sorts), [{ label: 'Owner', sort: 'ascending' }], 'Owner takes the sort')
	assert.ok(ascending(byOwner.rows.map((row) => row.owner)), message('ascending', byOwner.rows, 'owner'))

	await head('Mode').locator('.table__sort').click()
	const byMode = await read()
	assert.deepEqual(active(byMode.sorts), [{ label: 'Mode', sort: 'ascending' }], 'Mode takes the sort')
	assert.ok(ascending(byMode.rows.map((row) => row.mode)), message('ascending', byMode.rows, 'mode'))

	// ---- the order is the user's, so a folder change keeps it -----------------------------
	await head('Name').locator('.table__sort').click()
	await head('Name').locator('.table__sort').click()
	const reversedRows = await read()
	assert.deepEqual(active(reversedRows.sorts), [{ label: 'Name', sort: 'descending' }], 'Name is descending')

	await page.locator('.tree .tree__label[title="/var"]').click()
	await page.waitForFunction(() => location.hash === '#/var')
	await page.waitForSelector('.files__pane--listing tbody tr')
	const moved = await read()
	assert.deepEqual(active(moved.sorts), [{ label: 'Name', sort: 'descending' }], 'another folder keeps the column')

	await page.locator('.tree .tree__label[title="/proc"]').click()
	await page.waitForFunction(() => location.hash === '#/proc')
	await page.waitForSelector('.files__pane--listing tbody tr')
	const back = await read()
	assert.deepEqual(
		back.rows.map((row) => row.name),
		[...back.rows.map((row) => row.name)].sort().reverse(),
		'and coming back, the rows are still in it',
	)

	// ---- the rows themselves say the column is theirs -------------------------------------
	const sorted = await page.evaluate(() =>
		[...document.querySelectorAll('.files__pane--listing thead th')].map((cell) => cell.getAttribute('aria-sort')),
	)
	assert.equal(sorted.filter((value) => value === 'descending').length, 1, 'exactly one column is in use')
	assert.equal(sorted.at(-1), null, 'the delete cell holds a button, not a sort')
}
