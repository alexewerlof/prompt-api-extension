import assert from 'node:assert/strict'

export const name = '54-terminal'

/**
 * The shell, in the file explorer's bottom pane.
 *
 * No model and no fake server are involved: the pane calls `runShellCommand` as `lm` and prints
 * the tool result verbatim. That is what makes it a useful feedback loop — if a command reads
 * wrong here, it reads wrong for the model. It is also mounted in the directory the tree is
 * showing, which is what stands in for the `cd` the shell deliberately does not have.
 */

async function type(page, command) {
	await page.locator('.terminal__input').fill(command)
	await page.locator('.terminal__input').press('Enter')
}

async function waitForOutput(page, text) {
	await page.waitForFunction((needle) => document.body.innerText.includes(needle), text)
}

/** Wait until the newest block is this command — the run finished and was drawn. */
async function waitForCommand(page, command) {
	await page.waitForFunction(
		(needle) => [...document.querySelectorAll('.terminal__command')].at(-1)?.textContent === needle,
		command,
	)
}

export async function run(ctx) {
	const { page } = ctx
	await ctx.openPage({}, '/files.html#/etc')
	// The explorer is a desktop page; the panel's 520px would only squeeze it.
	await page.setViewportSize({ width: 1280, height: 900 })
	await page.waitForSelector('.terminal__input')

	// The prompt is the row: the path as crumbs, then the `$` where typing starts, and the
	// placeholder points at the one command that lists the rest.
	assert.equal(await page.locator('.terminal__head .path-crumbs__current').textContent(), 'etc')
	assert.equal(await page.locator('.terminal__prompt').textContent(), '$ command')
	assert.equal(await page.locator('.terminal__input').getAttribute('placeholder'), 'help')
	assert.equal(await page.locator('.terminal__hint').count(), 0)

	// `pwd` answers with the directory the prompt names. The block names the command and nothing
	// else: the model's copy carries `/etc$ pwd`, the terminal draws its own prompt.
	await type(page, 'pwd')
	await waitForOutput(page, '/etc')
	assert.equal(await page.locator('.terminal__command').last().textContent(), 'pwd')
	assert.equal(await page.locator('.terminal__output').last().textContent(), '/etc')

	// The caret stays at the prompt after Enter. Chromium keeps focus on an input it disables, so
	// asserting focus alone would not catch a regression: the promise is that the prompt is never
	// disabled in the first place, because browsers differ on what that does to the caret.
	await page.evaluate(() => {
		const input = document.getElementById('terminal-input')
		window.__terminalDisabled = []
		new MutationObserver((records) => {
			for (const record of records) {
				if (record.attributeName === 'disabled') window.__terminalDisabled.push(input.disabled)
			}
		}).observe(input, { attributes: true, attributeFilter: ['disabled'] })
	})
	await type(page, 'whoami')
	await waitForCommand(page, 'whoami')
	assert.deepEqual(await page.evaluate(() => window.__terminalDisabled), [])
	assert.equal(await page.evaluate(() => document.activeElement?.id), 'terminal-input')
	await page.keyboard.type('pw')
	assert.equal(await page.locator('.terminal__input').inputValue(), 'pw')
	await page.locator('.terminal__input').fill('')

	// The long form shows the mount table with modes: the answer to "what may I read here".
	await type(page, 'ls -l /')
	await waitForOutput(page, 'etc')
	const listing = await page.locator('.terminal__output').last().textContent()
	assert.match(listing, /dr-xr-x--- 1 user agents \d+ \d{4}-\d{2}-\d{2} \d{2}:\d{2} etc/)
	assert.match(listing, /tmp/)

	// A rendered file, read as the model reads it.
	await type(page, 'cat /etc/passwd')
	await waitForOutput(page, 'lm:x:1001:1000:')
	const passwd = await page.locator('.terminal__output').last().textContent()
	assert.match(passwd, /user:x:1000:1001:/)

	// The clock command that replaced the clock tool.
	await type(page, 'date')
	await waitForOutput(page, 'ISO week')

	// The tree's map is a command, not a file: one line per mount, with what `lm` may do and
	// what the directory holds. This is where the dot-directories' full paths come from.
	await type(page, 'mount')
	await waitForCommand(page, 'mount')
	const mounts = await page.locator('.terminal__output').last().textContent()
	assert.match(mounts, /local-browser-ai on \/tmp type idb \(rw,shared,cleared-on-start\) — /)
	assert.match(mounts, /local-browser-ai on \/etc type render \(ro\) — /)
	assert.match(mounts, /\/home\/user\/\.local\/share\/local-browser-ai\/memory/)

	// Finding a path by name, with the one wildcard form the shell has. Unquoted, because `*` is
	// an ordinary character here and only `find -name` reads it — the echo quotes it, since a `*`
	// word is not one of the tokens `shellQuote` leaves bare.
	await type(page, 'find / -maxdepth 2 -name pass*')
	await waitForCommand(page, 'find / -maxdepth 2 -name "pass*"')
	assert.equal(await page.locator('.terminal__output').last().textContent(), '/etc/passwd')

	await type(page, 'find / -maxdepth 1 -type d')
	await waitForCommand(page, 'find / -maxdepth 1 -type d')
	assert.deepEqual((await page.locator('.terminal__output').last().textContent()).split('\n'), [
		'/',
		'/etc',
		'/home',
		'/proc',
		'/tmp',
		'/var',
	])

	// One command at a time: a new submission replaces the previous result rather than stacking
	// under it, so the pane always answers the last question and nothing else.
	await type(page, 'whoami')
	await waitForCommand(page, 'whoami')
	assert.equal(await page.locator('.terminal__entry').count(), 1, 'the pane holds one result')
	assert.equal(await page.locator('.terminal__output').last().textContent(), 'lm')

	await type(page, 'uname -a')
	await waitForCommand(page, 'uname -a')
	assert.match(await page.locator('.terminal__output').last().textContent(), /Local Browser AI \d+\.\d+\.\d+/)

	// The command list, on demand: the same text the tool description carries.
	await type(page, 'help')
	await waitForCommand(page, 'help')
	assert.match(await page.locator('.terminal__output').last().textContent(), /uname \[-a\]/)

	// A refusal is a result, not a hang: pipes are named, and the exit code is shown.
	await type(page, 'cat /etc/passwd | head -n 1')
	await waitForOutput(page, 'pipes are not supported')
	assert.match(await page.locator('.terminal__status').last().textContent(), /exit 2/)

	// Ctrl+L clears the result back to the welcome line, because `clear` is not a command.
	await page.locator('.terminal__input').press('Control+l')
	await page.waitForFunction(() => document.querySelectorAll('.terminal__output').length === 0)
	assert.equal(await page.locator('.terminal__welcome').count(), 1)
}
