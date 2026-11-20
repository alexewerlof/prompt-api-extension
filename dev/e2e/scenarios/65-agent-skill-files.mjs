import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'

export const name = '65-agent-skill-files'

/**
 * Agents and skills are *files*, and Settings links to them instead of rendering them.
 *
 * This is the promise of the two settings sections: a shipped agent is readable at
 * `/usr/share/.agents/<id>.agent.md`, a skill at `/usr/share/skills/<id>/SKILL.md`, the shared
 * system prompt at `/usr/share/system.md`, the user's own live under `~`, and the page that lists
 * them opens the file in the explorer rather than printing the prompt beside a set of fields.
 * Creating a skill is the one write, and it lands in the tree where the row links.
 */
export async function run(ctx) {
	await ctx.open({ settings: localSettings('http://127.0.0.1:1/v1') })

	// 1. Settings → Agents names the files and renders none of them.
	const settings = await ctx.openExtra({ settings: localSettings('http://127.0.0.1:1/v1') }, '/settings.html#agents')
	await settings.waitForSelector('.settings__content .row-item')

	const rows = settings.locator('.settings__content .row-item')
	assert.equal(await rows.count(), 3, 'the default agent ships beside the two specialised ones')
	const ask = rows.filter({ hasText: 'Ask' })
	assert.equal(
		await ask.locator('.file-link').getAttribute('title'),
		'/usr/share/.agents/ask.agent.md',
		'the agent a chat answers with is an ordinary file, not a special case',
	)
	assert.ok((await ask.locator('.badge').allInnerTexts()).includes('default'), 'and it is marked as the default')
	const deepResearch = rows.filter({ hasText: 'Deep research' })
	assert.equal(
		await deepResearch.locator('.file-link').getAttribute('title'),
		'/usr/share/.agents/deep-research.agent.md',
		'the row links to the file the model is given',
	)
	// The instructions are not on the page: the file is the one rendering of them.
	const agentText = await settings.locator('.settings__content').innerText()
	assert.doesNotMatch(agentText, /Work from sources, never from memory/, 'the prompt is not rendered')
	assert.doesNotMatch(agentText, /search_web, read_page/, 'nor are the frontmatter tools')

	// 2. The file it names exists, and holds the document.
	const agents = await ctx.openExtra({}, '/files.html#/usr/share/.agents')
	await agents.waitForSelector('.files__pane--listing')
	await agents.locator('.listing__name', { hasText: 'deep-research.agent.md' }).first().click()
	await agents.waitForSelector('.files__pane--contents >> text=name: Deep research', { timeout: 15000 })

	// 3. Settings → Context links to the shared prompt, which is a file in the same tree.
	const context = await ctx.openExtra({}, '/settings.html#context')
	await context.waitForSelector('.settings__content .row-item')
	assert.equal(
		await context.locator('.row-item .file-link').first().getAttribute('title'),
		'/usr/share/system.md',
		'the prompt every agent appends to is read where it lives',
	)
	const shared = await ctx.openExtra({}, '/files.html#/usr/share')
	await shared.waitForSelector('.files__pane--listing')
	await shared.locator('.listing__name', { hasText: 'system.md' }).first().click()
	await shared.waitForSelector('.files__pane--contents >> text=You are Local Browser AI', { timeout: 15000 })

	// 4. Settings → Skills lists the three shipped skills, each with its own path.
	const skills = await ctx.openExtra({}, '/settings.html#skills')
	await skills.waitForSelector('.settings__content .row-item')
	const skillRows = skills.locator('.settings__content .row-item')
	assert.equal(await skillRows.count(), 3)
	assert.equal(
		await skillRows.filter({ hasText: 'long-document' }).locator('.file-link').getAttribute('title'),
		'/usr/share/skills/long-document/SKILL.md',
	)

	// 5. Creating one writes the file under `~/skills` and the row links to it there.
	await skills.locator('button', { hasText: 'New skill' }).click()
	await skills.locator('.mcp-editor input').first().fill('job-application')
	await skills.locator('.mcp-editor input').nth(1).fill('Tailor a CV from a profile and a job description.')
	await skills.locator('button', { hasText: 'Create and open' }).click()
	await skills.waitForSelector('.row-item:has-text("job-application")', { timeout: 15000 })

	const created = skills.locator('.row-item', { hasText: 'job-application' })
	assert.equal(await created.locator('.badge').first().innerText(), 'yours')
	assert.equal(
		await created.locator('.file-link').getAttribute('title'),
		'/home/user/skills/job-application/SKILL.md',
	)

	// The file the row names is the file that was written, frontmatter and all.
	const mine = await ctx.openExtra({}, '/files.html#/home/user/skills/job-application')
	await mine.waitForSelector('.files__pane--listing')
	await mine.locator('.listing__name', { hasText: 'SKILL.md' }).first().click()
	await mine.waitForSelector('.files__pane--contents >> text=job-application', { timeout: 15000 })
	const text = await mine.locator('.files__pane--contents').innerText()
	assert.match(text, /description: Tailor a CV/)
	assert.match(text, /# job-application/)
}
