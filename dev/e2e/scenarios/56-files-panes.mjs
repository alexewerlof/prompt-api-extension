import assert from 'node:assert/strict'

export const name = '56-files-panes'

/**
 * The file explorer's seams, and the terminal under them.
 *
 * The page is desktop-only, so the three columns never stack: the boundaries between them are
 * lines that can be dragged, exactly like the composer's top edge, because they are the same
 * gesture (`usePaneResize`) over the same limits (`resize.ts`). Under them sits the shell, in the
 * directory the tree is showing — which is what makes the missing `cd` a non-problem, since the
 * user picks the place with the tree instead of typing its name.
 */
export async function run(ctx) {
	// A file is open, so all four regions exist: the file pane and its seam are mounted only when
	// there is something to show.
	await ctx.openPage({}, '/files.html#/etc/passwd')
	const { page } = ctx
	// The explorer is a desktop page: a Chrome extension has no mobile build, so the three
	// columns never stack and there is no narrow variant to check.
	await page.setViewportSize({ width: 1280, height: 900 })
	// `.files` is on the loading placeholder too, so the wait names a pane only the real shell has.
	await page.waitForSelector('.files__panes .files__pane--tree')

	const box = (selector) =>
		page.evaluate((sel) => {
			const element = document.querySelector(sel)
			if (!element) return null
			const rect = element.getBoundingClientRect()
			return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
		}, selector)

	/** Grab a seam at its middle and drag it by (`dx`, `dy`). */
	const drag = async (selector, dx, dy) => {
		const handle = await box(selector)
		assert.ok(handle, `${selector} must be on screen`)
		const x = handle.x + handle.width / 2
		const y = handle.y + handle.height / 2
		await page.mouse.move(x, y)
		await page.mouse.down()
		await page.mouse.move(x + dx, y + dy, { steps: 10 })
		await page.mouse.up()
	}

	/** Wait until a selector's width or height settles at `want`. */
	const waitForSize = (selector, dimension, want) =>
		ctx.waitFor(
			([sel, key, size]) => {
				const element = document.querySelector(sel)
				if (!element) return false
				return Math.abs(element.getBoundingClientRect()[key] - size) < 3
			},
			[selector, dimension, want],
		)

	const tree = page.locator('.files__separator--tree')
	const contents = page.locator('.files__separator--contents')
	const terminal = page.locator('.files__separator--terminal')

	// ---- the seams say what they are ------------------------------------------------------
	assert.equal(await tree.getAttribute('role'), 'separator')
	assert.equal(await tree.getAttribute('aria-orientation'), 'vertical')
	assert.equal(await contents.getAttribute('aria-orientation'), 'vertical')
	assert.equal(await terminal.getAttribute('aria-orientation'), 'horizontal')
	assert.match(await tree.getAttribute('aria-label'), /tree/i)
	assert.match(await contents.getAttribute('aria-label'), /contents/i)
	assert.match(await terminal.getAttribute('aria-label'), /terminal/i)

	// The three columns live in one row and the terminal spans the width under them: the file
	// pane is never moved under the listing, whatever the window.
	assert.ok((await box('.files__panes')).width > 0)
	const opening = {
		tree: await box('.files__pane--tree'),
		listing: await box('.files__pane--listing'),
		filePane: await box('.files__pane--contents'),
		terminal: await box('.files__pane--terminal'),
	}
	assert.ok(Math.abs(opening.filePane.y - opening.listing.y) < 2, 'the file pane is beside the listing')
	assert.ok(opening.terminal.y > opening.listing.y + 10, 'the terminal is under the three')

	// ---- the tree seam moves the tree, and the listing pays -------------------------------
	await drag('.files__separator--tree', 80, 0)
	await waitForSize('.files__pane--tree', 'width', opening.tree.width + 80)
	const grownTree = await box('.files__pane--tree')
	const givenUp = await box('.files__pane--listing')
	assert.ok(Math.abs(grownTree.width - (opening.tree.width + 80)) < 3, `tree is ${grownTree.width}px`)
	assert.ok(
		Math.abs(givenUp.width - (opening.listing.width - 80)) < 3,
		`the listing kept ${givenUp.width}px instead of giving up 80`,
	)
	// The seam is one gesture: the file pane and the terminal are not in it.
	assert.ok(Math.abs((await box('.files__pane--contents')).width - opening.filePane.width) < 2)
	assert.ok(Math.abs((await box('.files__pane--terminal')).height - opening.terminal.height) < 2)

	// Two clicks inside the double-click window forget the drag.
	await tree.dblclick()
	await waitForSize('.files__pane--tree', 'width', opening.tree.width)
	assert.equal(await tree.getAttribute('aria-valuenow'), null, 'a reset line reports no height')

	// ---- the contents seam is the same gesture, mirrored ---------------------------------
	await drag('.files__separator--contents', -60, 0)
	await waitForSize('.files__pane--contents', 'width', opening.filePane.width + 60)
	assert.ok(
		Math.abs((await box('.files__pane--tree')).width - opening.tree.width) < 2,
		'the contents seam must not move the tree',
	)

	// Arrow keys are the keyboard's version of the same drag: left grows the contents.
	await contents.focus()
	await page.keyboard.press('ArrowLeft')
	await waitForSize('.files__pane--contents', 'width', opening.filePane.width + 60 + 16)
	await page.keyboard.press('ArrowRight')
	await waitForSize('.files__pane--contents', 'width', opening.filePane.width + 60)

	// ---- the terminal seam ----------------------------------------------------------------
	await drag('.files__separator--terminal', 0, -100)
	await waitForSize('.files__pane--terminal', 'height', opening.terminal.height + 100)
	const taller = await box('.files__pane--terminal')
	assert.ok(Math.abs(taller.height - (opening.terminal.height + 100)) < 4, `terminal is ${taller.height}px`)
	assert.ok(
		(await box('.files__pane--tree')).height < opening.tree.height,
		'the panes above give way to the terminal',
	)

	// ---- the shell runs where the tree is -------------------------------------------------
	assert.equal(
		await page.locator('.terminal__head .path-crumbs__current').textContent(),
		'etc',
		'the prompt names the directory the command runs in',
	)
	const run = async (command, expected) => {
		await page.locator('.terminal__input').fill(command)
		await page.locator('.terminal__input').press('Enter')
		await ctx.waitFor(
			(value) => [...document.querySelectorAll('.terminal__output')].at(-1)?.textContent === value,
			expected,
		)
	}
	await run('pwd', '/etc')

	// ---- collapse and expand --------------------------------------------------------------
	await page.locator('.terminal__toggle').click()
	await ctx.waitFor(() => !document.querySelector('.terminal__scroll'))
	assert.equal(await page.locator('.terminal__toggle').getAttribute('aria-expanded'), 'false')
	const collapsed = await box('.files__pane--terminal')
	const head = await box('.terminal__head')
	assert.ok(Math.abs(collapsed.height - head.height) < 2, `collapsed pane is ${collapsed.height}px`)
	// A hidden prompt cannot hold the caret, so it is handed to the control that did this.
	assert.equal(
		await page.evaluate(() => document.activeElement?.classList.contains('terminal__toggle')),
		true,
		'the toggle keeps the caret',
	)

	await page.locator('.terminal__toggle').click()
	await waitForSize('.files__pane--terminal', 'height', taller.height)
	// The transcript is what a fold must not lose.
	assert.equal(await page.locator('.terminal__output').last().textContent(), '/etc')

	// The chevron is not the only way out: pulling the seam up from the collapsed head is a
	// request to open it, because the pointer is already saying how much.
	await page.locator('.terminal__toggle').click()
	await ctx.waitFor(() => !document.querySelector('.terminal__scroll'))
	await drag('.files__separator--terminal', 0, -60)
	await ctx.waitFor((want) => {
		const pane = document.querySelector('.files__pane--terminal')
		return (
			Boolean(document.querySelector('.terminal__scroll')) && (pane?.getBoundingClientRect().height ?? 0) > want
		)
	}, collapsed.height + 40)
	assert.equal(await page.locator('.terminal__toggle').getAttribute('aria-expanded'), 'true')

	// ---- the prompt follows the tree, and the file pane follows the file --------------------
	await page.locator('.tree__label[title="/home"]').click()
	await ctx.waitFor((want) => location.hash === want, '#/home')
	await ctx.waitFor(() => document.querySelector('.terminal__head .path-crumbs__current')?.textContent === 'home')
	// A directory route closes the file, so its pane leaves and the listing keeps the width.
	await ctx.waitFor(() => !document.querySelector('.files__pane--contents'))
	// Two columns, not three with an empty one: the file pane is not mounted at all.
	const columns = await page.evaluate(
		() => getComputedStyle(document.querySelector('.files__panes')).gridTemplateColumns.split(' ').length,
	)
	assert.equal(columns, 2, 'the grid is two columns without a file')
	assert.ok(Math.abs((await box('.files__pane--listing')).y - (await box('.files__pane--tree')).y) < 2)
	await run('pwd', '/home')

	// ---- a reload starts at the stylesheet's sizes ---------------------------------------
	// The route is a directory, so there is no file pane: the grid is two columns and the
	// dragged *contents* width has nowhere to apply.
	await page.reload()
	await page.waitForSelector('.files__panes .files__pane--tree')
	assert.ok(
		Math.abs((await box('.files__pane--tree')).width - opening.tree.width) < 3,
		'tree reopened at its own width',
	)
	assert.equal(await page.locator('.files__pane--contents').count(), 0, 'still no file pane')
	assert.ok(
		Math.abs((await box('.files__pane--terminal')).height - opening.terminal.height) < 3,
		'the terminal reopened at its default height',
	)
	// The route survived, so the shell is still in the folder the user left it in.
	assert.equal(
		await page.locator('.terminal__head .path-crumbs__current').textContent(),
		'home',
		'the prompt still names /home',
	)

	// ---- the shell's commands are a directory -----------------------------------------
	// `/bin` is rendered from the command registry, so "what can I run" is a listing rather than
	// a second tool, and the explorer draws it like any other directory: mode, owner and date.
	await page.locator('.tree__label[title="/bin"]').click()
	await ctx.waitFor((want) => location.hash === want, '#/bin')
	await ctx.waitFor(() => document.querySelectorAll('.listing tbody tr').length > 10)
	const commands = await page.evaluate(() =>
		[...document.querySelectorAll('.listing tbody tr')].map((row) =>
			[...row.querySelectorAll('td')].map((cell) => cell.textContent ?? ''),
		),
	)
	assert.ok(commands.length >= 10, `expected the commands, got ${commands.length}`)
	const names = commands.map((cells) => cells[0])
	assert.deepEqual(names, [...names].sort(), 'ls /bin is the registry, already sorted')
	for (const cells of commands) {
		assert.equal(cells[1], '-rwxr-xr-x', `${cells[0]} is executable and readable`)
		assert.equal(cells[2], 'user:agents', `${cells[0]} owner`)
		assert.match(cells[4] ?? '', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, `${cells[0]} is dated by the build`)
	}
	// A rendered file is part of the tree rather than something in it, so no row offers a delete.
	assert.equal(await page.locator('.listing tbody button[aria-label^="Delete"]').count(), 0)

	// Reading one is the point: the usage line a model retries a mistyped call from.
	await page.locator('.listing__name', { hasText: 'grep' }).click()
	await ctx.waitFor((want) => location.hash === want, '#/bin/grep')
	await ctx.waitFor(() => document.querySelector('.files__pane--contents pre') !== null)
	const record = await page.locator('.files__pane--contents pre').textContent()
	assert.match(record, /^# grep — /)
	assert.match(record, /# usage: grep \[-i\] \[-n\] \[-C N\] text \[path \.\.\.\]/)
}
