import assert from 'node:assert/strict'

export const name = '52-ui-gallery'

/**
 * The component kit, checked once.
 *
 * Appearance assertions used to live in the scenario of whichever page happened to use the
 * component: the popover seam was asserted in the Pages menu and again in the model picker, the
 * prompt band's token in the composer, the ring in two places. Each of those ran a fake server, a
 * reload or a full chat to reach the same CSS.
 *
 * They are here instead, against the gallery, where every component is one route away with no
 * model and no state. What stays in the page scenarios is behaviour: that the state reaches the
 * right element, that the click does what it says, that the request carries the right text.
 *
 * The gallery is also a rendering guard: it imports all four surfaces' stylesheets at once, so a
 * rule that escapes its page shows up as damage here.
 */

/** The scopes the assertions read; each is a route of its own. */
const NAV = '#navigation'
const CONTAINERS = '#containers'

/** The sections in reading order, which is also the rail's order. */
const SECTIONS = [
	['foundations', 'Foundations'],
	['controls', 'Controls'],
	['navigation', 'Navigation and menus'],
	['feedback', 'Feedback'],
	['containers', 'Containers and shells'],
	['data', 'Data'],
	['chat', 'Chat parts'],
	['markdown', 'Markdown'],
	['dialogs', 'Overlays'],
]

export async function run(ctx) {
	await ctx.openPage({}, '/ui.html')
	const { page } = ctx
	// A stable, wide viewport: the gallery is a fixed column, and geometry asserted at a
	// panel-width viewport would be measuring the window instead of the component.
	await page.setViewportSize({ width: 1280, height: 900 })
	await page.waitForSelector('.ui__section')

	/**
	 * Open one section. The rail writes the fragment and the page renders that section alone, so
	 * every assertion below names the route it belongs to instead of relying on scroll position.
	 */
	const open = async (id) => {
		await page.locator(`.ui__rail a[href="#${id}"]`).click()
		await page.waitForFunction((want) => {
			const section = document.querySelector('.ui__section')
			return section?.id === want && location.hash === `#${want}`
		}, id)
	}

	// ---- the shell -----------------------------------------------------------------------
	// One section per view, and the route is what selects it. The rail is the index, the page is
	// the scroller, and only that section is in the document.
	assert.deepEqual(
		await page
			.locator('.ui__rail a')
			.evaluateAll((links) => links.map((link) => (link.getAttribute('href') ?? '').slice(1))),
		SECTIONS.map(([id]) => id),
		'one rail row per section, in reading order',
	)
	assert.equal(await page.locator('.ui__section').count(), 1, 'a route renders exactly one section')
	assert.equal(
		await page.locator('.ui__section').getAttribute('id'),
		'foundations',
		'the bare page is the first section',
	)
	assert.equal(await page.evaluate(() => location.hash), '#foundations', 'the route is written on load')
	assert.equal((await page.locator('.ui__group').count()) > 4, true, 'the section renders its samples')

	const shell = await page.evaluate(() => {
		const rail = document.querySelector('.ui__rail')
		const bar = document.querySelector('.ui__bar')
		if (!rail || !bar) throw new Error('the gallery shell must render a bar and a rail')
		return {
			sections: rail.querySelectorAll('a.nav-row').length,
			marked: rail.querySelectorAll('a.nav-row--selected').length,
			selected: rail.querySelector('a.nav-row--selected')?.textContent?.trim(),
			railTop: rail.getBoundingClientRect().top,
			barBottom: bar.getBoundingClientRect().bottom,
			pageScrolls: getComputedStyle(document.querySelector('.ui')).overflowY,
			// The shell clips: the page is the scroll container, so the document must not become a
			// second, unreachable scroller — `body` hides its overflow, and a leaked child would
			// still move it.
			documentScrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
		}
	})
	assert.equal(shell.sections, SECTIONS.length, 'one rail row per section')
	assert.equal(shell.marked, 1, 'exactly one section is current')
	assert.equal(shell.selected, 'Foundations', 'the first section is current on load')
	assert.equal(shell.pageScrolls, 'auto', 'the page is the scroll container')
	assert.ok(Math.abs(shell.railTop - shell.barBottom) <= 1, 'the rail sits directly under the bar')
	assert.equal(shell.documentScrolls, false, 'the shell clips, so the document is one viewport tall')

	// ---- routing -------------------------------------------------------------------------
	// A rail click swaps the section, and the old one is gone rather than hidden below.
	await open('data')
	assert.deepEqual(await page.locator('.ui__section').evaluateAll((sections) => sections.map((s) => s.id)), ['data'])
	assert.equal(await page.locator('.ui__rail a.nav-row--selected').textContent(), 'Data')
	assert.equal(await page.locator('.ui__section-title').textContent(), 'Data')

	// Back is a history entry per route, so it returns to the previous section.
	await page.goBack()
	await page.waitForFunction(() => document.querySelector('.ui__section')?.id === 'foundations')
	assert.equal(await page.locator('.ui__rail a.nav-row--selected').textContent(), 'Foundations')

	// A deep link is a cold load: the route names the section, so there is nothing to scroll to.
	await page.goto(`${page.url().split('#')[0]}#dialogs`)
	await page.waitForSelector('.ui__section')
	assert.equal(await page.locator('.ui__section').getAttribute('id'), 'dialogs')
	assert.equal(await page.locator('.ui__rail a.nav-row--selected').textContent(), 'Overlays')

	// An unknown fragment falls back to the first section and is rewritten, so the URL is never a
	// dead end.
	await page.goto(`${page.url().split('#')[0]}#nope`)
	await page.waitForSelector('.ui__section')
	assert.equal(await page.locator('.ui__section').getAttribute('id'), 'foundations')
	assert.equal(await page.evaluate(() => location.hash), '#foundations')

	// Every section renders, and it is the only one on screen. This is the gallery's own
	// contract: a component added to the app is added here, and a route that throws fails the run.
	for (const [id, title] of SECTIONS) {
		await open(id)
		assert.equal(await page.locator('.ui__section-title').textContent(), title, `${id} renders its title`)
		assert.equal(await page.locator('.ui__section').count(), 1)
		assert.equal((await page.locator('.ui__group').count()) > 0, true, `${id} renders samples`)
	}

	// ---- the bar's two controls ----------------------------------------------------------
	// The theme is one line at the end of the bar, after the text size: the two controls that
	// change a component's shape rather than its content. One segment is current, and a click sets
	// the page's own `data-theme` — the attribute every surface reads, so one click shows the whole
	// kit in the other palette.
	const themeRows = page.locator('.ui__theme button')
	assert.deepEqual(await themeRows.allTextContents(), ['System', 'Light', 'Dark'])
	assert.equal(await page.locator('.ui__theme [aria-pressed="true"]').textContent(), 'System')
	// Both controls live in the bar, the palette after the type scale, in DOM order as on screen.
	const barOrder = await page.evaluate(() =>
		[...document.querySelectorAll('.ui__bar .ui__controls > *')].map((child) =>
			child.classList.contains('ui__theme') ? 'theme' : 'size',
		),
	)
	assert.deepEqual(barOrder, ['size', 'theme'], 'the theme control follows the text size in the bar')
	// The bar is one row, so the rail can stick exactly under it at a known offset.
	const barHeight = await page.evaluate(() => document.querySelector('.ui__bar').getBoundingClientRect().height)
	assert.ok(barHeight <= 52, `the bar wrapped to ${barHeight}px`)

	for (const [label, value] of [
		['Dark', 'dark'],
		['Light', 'light'],
	]) {
		await page.locator('.ui__theme button', { hasText: label }).click()
		await page.waitForFunction((want) => document.documentElement.dataset.theme === want, value)
		assert.equal(await page.locator('.ui__theme [aria-pressed="true"]').textContent(), label)
		assert.equal(await page.locator('.ui__theme [aria-pressed="true"]').count(), 1, 'one theme is current')
	}
	await page.locator('.ui__theme button', { hasText: 'Dark' }).click()
	await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')

	// The theme and the text size are the two things that change a component's shape, and they go
	// through the same function the app uses.
	assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--text-scale')), '1')
	await page.locator('.ui__bar select').selectOption('very-large')
	await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--text-scale') === '1.5')
	// The scale reaches the components, not only the variable.
	const sizes = await page.evaluate(() => {
		const probe = document.createElement('span')
		probe.style.fontSize = 'var(--text-md)'
		document.body.append(probe)
		const size = getComputedStyle(probe).fontSize
		probe.remove()
		return size
	})
	assert.equal(sizes, '19.5px', `--text-md resolved to ${sizes} at very-large`)

	// Back to the light, designed scale for the geometry below: every figure in this file is the
	// designed pixel value, and a scaled type size would move the rows.
	await page.locator('.ui__theme button', { hasText: 'Light' }).click()
	await page.locator('.ui__bar select').selectOption('medium')
	await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--text-scale') === '1')

	// ---- the menu bar and its panel -------------------------------------------------------
	// A menu bar, not a row of buttons: the panel is the body of the item it belongs to — on the
	// item's own top edge with no gap, square and borderless where the two meet, and the same
	// surface, so the pair reads as one thing.
	await open('navigation')
	await page.locator(`${NAV} .pages-menu__trigger`).click()
	await page.waitForSelector(`${NAV} .popover--flush`)
	const seam = await page.evaluate((scope) => {
		const panel = document.querySelector(`${scope} .popover--flush`)
		const item = document.querySelector(`${scope} .menu-item[aria-expanded='true']`)
		if (!panel || !item) throw new Error('the menu must be open for this check')
		const panelBox = panel.getBoundingClientRect()
		const itemBox = item.getBoundingClientRect()
		const panelStyle = getComputedStyle(panel)
		const itemStyle = getComputedStyle(item)
		return {
			gap: panelBox.bottom - itemBox.top,
			aligned: Math.abs(panelBox.left - itemBox.left),
			radius: panelStyle.borderBottomLeftRadius,
			edge: panelStyle.borderBottomWidth,
			itemRadius: itemStyle.borderTopLeftRadius,
			itemSurface: itemStyle.backgroundColor,
			panelSurface: panelStyle.backgroundColor,
			zIndex: Number(getComputedStyle(item).zIndex),
		}
	}, NAV)
	assert.ok(Math.abs(seam.gap) <= 1, `the panel is ${seam.gap}px off the item's edge`)
	assert.ok(seam.aligned <= 1, 'the panel starts on the item’s own left edge')
	assert.equal(seam.radius, '0px', 'no rounding where the panel meets the bar')
	assert.equal(seam.edge, '0px', 'and no line between them')
	assert.equal(seam.itemRadius, '0px', 'the open item drops the rounded corners')
	assert.equal(seam.itemSurface, seam.panelSurface, 'the item is the top of the panel')
	assert.ok(seam.zIndex >= 31, 'the item is painted above the panel it opens')

	// A model row carries its facts on a second line, starting where the name does. The row is a
	// kit sample in the popover-body group: the panel's model menu hangs from the name in the
	// meta row, so there is no Model item on the bar to open.
	await page.keyboard.press('Escape')
	await page.waitForSelector(`${NAV} .popover__item--model`)
	const anatomy = await page.evaluate((scope) => {
		const row = document.querySelector(`${scope} .popover__item--model`)
		const name = row?.querySelector('.popover__item-main')
		const facts = row?.querySelector('.popover__item-facts')
		const token = row?.querySelector('.popover__item-token')
		if (!row || !name || !facts || !token) return null
		const box = (element) => element.getBoundingClientRect()
		return {
			nameLeft: box(name).left,
			factsLeft: box(facts).left,
			nameBottom: box(name).bottom,
			factsTop: box(facts).top,
			tokenLeft: box(token).left,
		}
	}, NAV)
	assert.ok(anatomy, 'the model row sample must render its two lines')
	assert.ok(Math.abs(anatomy.factsLeft - anatomy.nameLeft) <= 1, 'the facts line starts under the name')
	assert.ok(anatomy.factsTop >= anatomy.nameBottom - 1, 'the facts sit on a line below the name')
	assert.ok(Math.abs(anatomy.tokenLeft - anatomy.factsLeft) <= 1, 'the figures lead the facts line')

	// A group's label is a row, so a warning mark can lead it, and the label is small caps.
	const heading = await page.evaluate((scope) => {
		const group = document.querySelector(`${scope} .popover__group-label`)
		if (!group) return null
		const style = getComputedStyle(group)
		return { display: style.display, gap: style.gap, transform: style.textTransform }
	}, NAV)
	assert.ok(heading, 'a group label must render')
	assert.equal(heading.display, 'flex', 'a label is a row, so a mark can lead it')
	assert.equal(heading.transform, 'uppercase', 'group labels are small caps')

	await page.keyboard.press('Escape')

	// One row component at two densities: a menu row is a 40px pill that starts at the edge, a
	// tree row is compact because depth is its point.
	const rows = await page.evaluate((scope) => {
		const rail = document.querySelector(`${scope} .nav-row--rail`)
		const tree = document.querySelector(`${scope} .nav-row--tree`)
		const selected = document.querySelector(`${scope} .nav-row--selected`)
		return {
			railHeight: rail?.getBoundingClientRect().height,
			treeHeight: tree?.getBoundingClientRect().height,
			railRadius: rail ? getComputedStyle(rail).borderTopLeftRadius : null,
			selectedFill: selected ? getComputedStyle(selected).backgroundColor : null,
			selectedInk: selected ? getComputedStyle(selected).color : null,
		}
	}, NAV)
	assert.ok((rows.railHeight ?? 0) >= 40, `a rail row is ${rows.railHeight}px tall`)
	assert.ok((rows.treeHeight ?? 0) < 32, `a tree row is ${rows.treeHeight}px tall`)
	assert.equal(rows.railRadius, '0px', 'a rail row is flush left and rounded right')
	assert.ok(rows.selectedFill && rows.selectedFill !== 'rgba(0, 0, 0, 0)', 'a selected row has a fill')
	assert.ok(rows.selectedInk, 'and a foreground from the same pair')

	// A glyph has no colour of its own: it inherits the row's, so an icon, its label and the
	// disclosure chevron are one colour in normal, hover and selected — in either theme. A
	// separate icon token is what once left a selected row's folder glyph unreadable against its
	// own fill in dark.
	const glyphColours = () =>
		page.evaluate((scope) => {
			const pairs = [
				[`${scope} .nav-row--rail:not(.nav-row--selected):not(.ui__hover)`, 'a plain rail row'],
				[`${scope} .nav-row--rail.ui__hover`, 'a hovered rail row'],
				[`${scope} .nav-row--rail.nav-row--selected`, 'a selected rail row'],
				[`${scope} .nav-row--tree:not(.nav-row--selected)`, 'a plain tree row'],
				[`${scope} .nav-row--tree.nav-row--selected`, 'a selected tree row'],
			]
			return pairs.map(([selector, name]) => {
				const row = document.querySelector(selector)
				const glyphs = [...(row?.querySelectorAll('svg') ?? [])]
				if (!row || glyphs.length === 0) throw new Error(`${name} must draw a glyph`)
				return {
					name,
					row: getComputedStyle(row).color,
					glyphs: glyphs.map((glyph) => getComputedStyle(glyph).color),
				}
			})
		}, NAV)
	for (const theme of ['Light', 'Dark']) {
		await page.locator('.ui__theme button', { hasText: theme }).click()
		await page.waitForFunction(
			(label) =>
				document.querySelector(`.ui__theme button[aria-label="${label}"]`)?.getAttribute('aria-pressed') ===
				'true',
			`${theme} theme`,
		)
		for (const pair of await glyphColours()) {
			for (const glyph of pair.glyphs) {
				assert.equal(glyph, pair.row, `${pair.name} paints every glyph in the row's own colour (${theme})`)
			}
		}
	}
	await page.locator('.ui__theme button', { hasText: 'Light' }).click()

	// A pane table pins its head to its own scroller, wherever the page is.
	await open('data')
	const stickyHead = await page.evaluate(
		() => getComputedStyle(document.querySelector('#data .table--sticky thead th')).position,
	)
	assert.equal(stickyHead, 'sticky', 'a pane table pins its head')

	// A sortable heading is a button, and the mark beside it is the state: drawn only for the
	// column in use (faintly on a hover so the other headings still read as clickable), and it is
	// one of Lucide's `list-sort-*` glyphs rather than an arrow turned over — the lines shorten
	// toward the end the list runs to, which says "this column, this way". `aria-sort` carries the
	// same fact in words, so the painted state and the announced one cannot drift apart.
	const marks = () =>
		page.evaluate(() => {
			const heads = [...document.querySelectorAll('#data .table--sticky thead th')]
			return heads.map((head) => {
				const mark = head.querySelector('.table__sort-mark')
				const style = mark ? getComputedStyle(mark) : null
				return {
					label: head.textContent.trim(),
					sort: head.getAttribute('aria-sort'),
					glyph: mark?.getAttribute('class') ?? null,
					opacity: style?.opacity ?? null,
				}
			})
		})
	const markFor = (heads, label) => heads.find((head) => head.label === label)
	const directionOf = (mark) => (/list-sort-descending/.test(mark.glyph) ? 'descending' : 'ascending')

	const fresh = await marks()
	assert.equal(markFor(fresh, 'Name').sort, 'ascending', 'the listing opens in name order')
	assert.equal(markFor(fresh, 'Name').opacity, '1', 'the column in use draws its mark')
	assert.equal(markFor(fresh, 'Mode').opacity, '0', 'a column not in use draws none of it')
	assert.equal(directionOf(markFor(fresh, 'Name')), 'ascending', 'and the mark is the ascending one')

	await page.locator('#data .table--sticky thead th', { hasText: 'Name' }).locator('.table__sort').click()
	const turned = markFor(await marks(), 'Name')
	assert.equal(turned.sort, 'descending', 'a second click turns the column around')
	assert.equal(directionOf(turned), 'descending', 'and the mark becomes the descending one')

	await page.locator('#data .table--sticky thead th', { hasText: 'Modified' }).locator('.table__sort').click()
	const moved = await marks()
	assert.equal(markFor(moved, 'Modified').sort, 'ascending', 'a new column opens ascending')
	assert.equal(markFor(moved, 'Name').sort, 'none', 'and the column it replaced lets go')
	assert.equal(markFor(moved, 'Name').opacity, '0', 'so its mark goes with it')

	// The other headings say they are buttons only under the pointer. The hint fades in, so wait
	// for the transition rather than reading the first frame of it.
	await page.locator('#data .table--sticky thead th', { hasText: 'Owner' }).locator('.table__sort').hover()
	await page.waitForFunction(() => {
		const head = [...document.querySelectorAll('#data .table--sticky thead th')].find(
			(cell) => cell.textContent.trim() === 'Owner',
		)
		const mark = head?.querySelector('.table__sort-mark')
		if (!mark) return false
		const opacity = Number(getComputedStyle(mark).opacity)
		return opacity > 0 && opacity < 1
	})
	const hovered = await page.evaluate(() => {
		const head = [...document.querySelectorAll('#data .table--sticky thead th')].find(
			(cell) => cell.textContent.trim() === 'Owner',
		)
		return {
			mark: getComputedStyle(head.querySelector('.table__sort-mark')).opacity,
			// The label is inside the button, so the button is what paints it.
			ink: getComputedStyle(head.querySelector('.table__sort')).color,
		}
	})
	assert.ok(Number(hovered.mark) > 0 && Number(hovered.mark) < 1, 'a hovered heading hints at its mark')
	assert.equal(hovered.ink, 'rgb(31, 31, 31)', 'and its label comes forward with it')
	await page.mouse.move(0, 0)

	// ---- the composer -------------------------------------------------------------------
	// The composer is full-bleed: no gutter, no frame, the width of its surface, the prompt band
	// a shade darker than the page, and the menu bar flush against the resize line.
	await open('containers')
	const composer = await page.evaluate((scope) => {
		const element = document.querySelector(`${scope} .composer`)
		const menubar = document.querySelector(`${scope} .composer__menubar`)
		const box = document.querySelector(`${scope} .composer__box`)
		const resizer = document.querySelector(`${scope} .composer__resizer`)
		const shell = document.querySelector(`${scope} .page.app`)
		const probe = document.createElement('span')
		shell.append(probe)
		probe.style.background = 'var(--bg-sunken)'
		const sunken = getComputedStyle(probe).backgroundColor
		probe.style.background = 'var(--bg)'
		const canvas = getComputedStyle(probe).backgroundColor
		probe.remove()
		const style = getComputedStyle(element)
		const boxStyle = getComputedStyle(box)
		const resizerStyle = getComputedStyle(resizer)
		const before = getComputedStyle(resizer, '::before')
		return {
			padding: style.paddingTop,
			border: style.borderTopWidth,
			composerLeft: element.getBoundingClientRect().left,
			shellLeft: shell.getBoundingClientRect().left,
			menubarTop: menubar.getBoundingClientRect().top,
			resizerTop: resizer.getBoundingClientRect().top,
			grabHeight: resizer.getBoundingClientRect().height,
			cursor: resizerStyle.cursor,
			ruleThickness: before.height,
			rulePainted: before.content,
			band: boxStyle.backgroundColor,
			bandCursor: boxStyle.cursor,
			sunken,
			canvas,
		}
	}, CONTAINERS)
	assert.equal(composer.padding, '0px', 'the composer owns no gutter')
	assert.equal(composer.border, '0px', 'and no frame')
	assert.ok(Math.abs(composer.composerLeft - composer.shellLeft) <= 1, 'the composer is the full width')
	assert.ok(
		Math.abs(composer.menubarTop - composer.resizerTop) <= 5,
		`the menu bar is flush with the resize line (${composer.menubarTop} vs ${composer.resizerTop})`,
	)
	assert.notEqual(composer.band, composer.canvas, 'the prompt band is a shade darker than the panel')
	assert.equal(composer.band, composer.sunken, 'and that shade is the sunken surface token')
	assert.equal(composer.bandCursor, 'text', 'the band says typing lands here')
	// The resize line: a grab strip taller than the rule it paints, and a resize cursor.
	assert.ok(composer.grabHeight >= 8, `the grab area is only ${composer.grabHeight}px tall`)
	assert.equal(composer.cursor, 'ns-resize', 'the line says it can be dragged')
	assert.equal(composer.ruleThickness, '2px', `the rule is ${composer.ruleThickness} thick`)
	assert.notEqual(composer.rulePainted, 'none', 'the rule is painted by the strip')
	// Hovering darkens the rule, so it reads as grabbable before the button goes down. The
	// colour is read once its transition has settled — a reading taken mid-fade says nothing.
	const ruleColour = () =>
		page.evaluate(
			(scope) =>
				getComputedStyle(document.querySelector(`${scope} .composer__resizer`), '::before').backgroundColor,
			CONTAINERS,
		)
	await page.mouse.move(0, 0)
	await page.waitForTimeout(250)
	const resting = await ruleColour()
	await page.locator(`${CONTAINERS} .composer__resizer`).hover()
	await page.waitForTimeout(250)
	assert.notEqual(await ruleColour(), resting, 'hovering the line must darken it')

	// The seam is one atom in both orientations. The composer's line is the row, and it is bold
	// because it bounds the whole input area; the explorer's column seams are the same strip
	// turned ninety degrees, a hairline because they divide two panes of equal weight.
	const seamOf = (selector) =>
		page.evaluate(
			([scope, sel]) => {
				const element = document.querySelector(`${scope} ${sel}`)
				if (!element) return null
				const rule = getComputedStyle(element, '::before')
				return {
					cursor: getComputedStyle(element).cursor,
					grabWidth: element.getBoundingClientRect().width,
					ruleWidth: rule.width,
					ruleHeight: rule.height,
					rulePainted: rule.content,
					ruleColour: rule.backgroundColor,
				}
			},
			[CONTAINERS, selector],
		)
	const column = await seamOf('.files__separator--tree')
	assert.ok(column, 'the explorer sample must render its column seam')
	assert.equal(column.cursor, 'col-resize', 'a column seam says it moves sideways')
	assert.ok(column.grabWidth >= 8, `the column grab strip is only ${column.grabWidth}px wide`)
	assert.equal(column.ruleWidth, '1px', `the column rule is ${column.ruleWidth} wide`)
	assert.ok(Number.parseFloat(column.ruleHeight) > 100, 'the column rule runs the pane’s height')
	assert.notEqual(column.rulePainted, 'none', 'the column rule is painted by the strip')

	const pane = await seamOf('.files__separator--terminal')
	assert.ok(pane, 'the explorer sample must render the terminal seam')
	assert.equal(pane.cursor, 'ns-resize', 'the terminal seam is a row')
	assert.equal(pane.ruleHeight, '1px', `a pane seam is ${pane.ruleHeight} thick`)

	await page.mouse.move(0, 0)
	await page.waitForTimeout(250)
	await page.locator(`${CONTAINERS} .files__separator--tree`).hover()
	await page.waitForTimeout(250)
	assert.notEqual(
		(await seamOf('.files__separator--tree')).ruleColour,
		column.ruleColour,
		'hovering a seam darkens it',
	)

	// The focus ring is the prompt's and only the prompt's: the menus above and the actions below
	// sit outside the band, so focusing them cannot light it.
	const ring = () =>
		page.evaluate(
			(scope) => getComputedStyle(document.querySelector(`${scope} .composer__box`), '::after').opacity,
			CONTAINERS,
		)
	assert.equal(await ring(), '0', 'the band is unlit at rest')
	await page.locator(`${CONTAINERS} .composer__input`).focus()
	await page.waitForFunction(
		(scope) => getComputedStyle(document.querySelector(`${scope} .composer__box`), '::after').opacity === '1',
		CONTAINERS,
	)
	assert.equal(await ring(), '1', 'the prompt draws the ring')
	await page.locator(`${CONTAINERS} .composer__menubar .menu-item`).first().focus()
	await page.waitForFunction(
		(scope) => getComputedStyle(document.querySelector(`${scope} .composer__box`), '::after').opacity === '0',
		CONTAINERS,
	)
	assert.equal(await ring(), '0', 'a menu must not claim the prompt is focused')

	// The meta row names who answers: the agent leads it, the model follows, and the model is the
	// one that gives way — a long id is cut with an ellipsis and keeps its full text as its
	// tooltip, so the figures beside it never move.
	const meta = await page.evaluate((scope) => {
		const row = document.querySelector(`${scope} .composer__meta`)
		const agent = document.querySelector(`${scope} .composer__agent`)
		const model = document.querySelector(`${scope} .composer__model`)
		const value = model?.querySelector('.menu-item__value')
		const meter = row?.querySelector('.meter')
		if (!row || !agent || !model || !value || !meter) return null
		return {
			agentLeads: row.firstElementChild?.contains(agent) === true,
			modelFollowsAgent: agent.getBoundingClientRect().right <= model.getBoundingClientRect().left + 1,
			before: model.getBoundingClientRect().right <= meter.getBoundingClientRect().left + 1,
			title: model.getAttribute('title'),
			cut: getComputedStyle(value).textOverflow,
			truncated: value.scrollWidth > value.clientWidth,
			agentWhole: agent.scrollWidth <= agent.clientWidth,
		}
	}, CONTAINERS)
	assert.ok(meta)
	assert.equal(meta.agentLeads, true, 'the agent is the meta row’s first item')
	assert.equal(meta.modelFollowsAgent, true, 'and the model comes after it')
	assert.equal(meta.before, true, 'and it sits before the meter')
	assert.equal(meta.agentWhole, true, 'a short agent name keeps its width')
	assert.equal(meta.title, 'Qwen3.6-27B-MTP-UD-Q4_K_XL-131072-instruct', 'the full id is the tooltip')
	assert.equal(meta.cut, 'ellipsis', 'a long name is cut with an ellipsis')
	assert.equal(meta.truncated, true, 'and the name is what gives way')

	// The four shells are built from the same kit: a rule that escaped one still lands here.
	assert.equal((await page.locator('.page').count()) >= 4, true, 'the shells are side by side')
	assert.equal((await page.locator('.settings').count()) >= 1, true, 'Settings renders inside its frame')

	// The document view keeps a reading measure, declared in `ch` so it follows the text size.
	// The token keeps its authored unit; the resolved `max-width` is pixels, and what matters is
	// that it moves when the type scale does.
	const measure = () =>
		page.evaluate((scope) => {
			const view = document.querySelector(`${scope} .markdown-view`)
			const content = document.querySelector(`${scope} .markdown-view__content`)
			if (!view || !content) return null
			return {
				token: getComputedStyle(view).getPropertyValue('--viewer-measure').trim(),
				maxWidth: Number.parseFloat(getComputedStyle(content).maxWidth),
				width: content.getBoundingClientRect().width,
			}
		}, CONTAINERS)
	const medium = await measure()
	assert.ok(medium, 'the document view sample must render')
	assert.equal(medium.token, '74ch', 'the measure is declared in ch')
	assert.ok(medium.width <= medium.maxWidth + 1, 'the column never exceeds its measure')
	await page.locator('.ui__bar select').selectOption('large')
	await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--text-scale') === '1.25')
	const large = await measure()
	assert.ok(
		(large?.maxWidth ?? 0) > (medium.maxWidth ?? 0),
		`the measure did not grow with the text size (${medium.maxWidth} → ${large?.maxWidth})`,
	)
	await page.locator('.ui__bar select').selectOption('medium')
	await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--text-scale') === '1')

	// ---- screenshots ---------------------------------------------------------------------
	// The page is focused so that a snapshot is possible, and the snapshot unit is the **group** —
	// one component, its caption and its sample — because that is the largest thing Chromium can
	// photograph correctly: it cannot stitch past the window, so a capture of a whole section comes
	// back looking complete with its tail blank. Each group fits one screen, so each file is exact.
	//
	// The shell shots come first, while the bar and the rail are still sticky, since they are the
	// chrome those two images exist to show. Group shots come after `position: static` is forced on
	// both: an element capture re-scrolls its target into view, which would put the sticky bar back
	// over the component's first rows.
	await open('foundations')
	await page.evaluate(() => window.scrollTo(0, 0))
	await page.locator('.ui__theme button', { hasText: 'Light' }).click()
	await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
	await ctx.shot('shell-light')
	await page.locator('.ui__theme button', { hasText: 'Dark' }).click()
	await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
	await ctx.shot('shell-dark')

	await page.locator('.ui__theme button', { hasText: 'Light' }).click()
	await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
	await page.addStyleTag({ content: '.ui__bar, .ui__rail { position: static !important }' })

	/** A stable file name from a group's title: `#controls` + "Settings density" → controls-02-settings-density. */
	const slug = (text) =>
		text
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48)

	for (const [id] of SECTIONS) {
		await open(id)
		const groups = await page.locator(`#${id} .ui__group`).all()
		// A group is the snapshot unit, so it has to fit a window: Chromium cannot stitch past one,
		// and a capture of something taller returns a complete-looking image with a blank tail.
		// This is what keeps the artifacts honest as samples grow.
		const tallest = await page.evaluate(
			(want) =>
				Math.max(
					...[...document.querySelectorAll(`#${want} .ui__group`)].map(
						(g) => g.getBoundingClientRect().height,
					),
				),
			id,
		)
		assert.ok(tallest <= 880, `the tallest group in ${id} is ${Math.round(tallest)}px, past one screen`)
		for (const [index, group] of groups.entries()) {
			const title = (await group.locator('.ui__group-title').first().textContent()) ?? ''
			// The caption carries the classes after the name; only the name belongs in a file name.
			const name = title.replace(/(\.[\w-]+|\s--[\w-]+).*$/, '').trim() || `group-${index + 1}`
			await ctx.shot(`${id}-${String(index + 1).padStart(2, '0')}-${slug(name)}`, { element: group })
		}
	}
}
