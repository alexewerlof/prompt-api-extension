import { describe, expect, it } from 'vitest'
import { builtInAgentFiles, builtInAgents, builtInSkillText, builtInSkills, builtInSystemPrompt } from './index'
import { DEFAULT_AGENT_ID } from '../../../core/agents'
import { BUILTIN_AGENTS_DIR, SYSTEM_PROMPT_PATH } from '../../../core/fs/locations'
import { BUILT_IN_TOOL_IDS } from '../../../core/settings'
import { describeSkillsBlock, skillBudgetReport, SKILLS_BLOCK_MAX_TOKENS } from '../../../core/skills'

/**
 * The guard over the shipped content.
 *
 * A built-in agent or skill is a file a person tunes by hand, which means it can grow past what a
 * small window can pay for without anything failing. These tests are the only thing that notices:
 * they read the real files through the same glob the bundle uses, so a change to a document fails
 * CI rather than a turn at 12 tokens/s.
 */

describe('the built-in agents', () => {
	it('all parse, with an id, a name and some instructions', () => {
		expect(builtInAgents.length).toBeGreaterThan(0)
		for (const agent of builtInAgents) {
			expect(agent.id).toMatch(/^[a-z0-9][a-z0-9-]*$/)
			expect(agent.name.trim()).not.toBe('')
			expect(agent.description.trim()).not.toBe('')
			expect(agent.instructions.trim()).not.toBe('')
			expect(agent.builtIn).toBe(true)
		}
	})

	it('only names tools this build ships, so an agent cannot promise one that is gone', () => {
		const known = new Set(BUILT_IN_TOOL_IDS)
		for (const agent of builtInAgents) {
			for (const tool of agent.tools ?? []) expect(known.has(tool), `${agent.id} names ${tool}`).toBe(true)
		}
	})

	it('keeps the instructions short enough to append to every request they run on', () => {
		for (const agent of builtInAgents) {
			// 1,200 characters is ~300 tokens: a paragraph, not a document.
			expect(agent.instructions.length, agent.id).toBeLessThan(1_200)
		}
	})

	it('names a file in the tree, which is what Settings links to', () => {
		for (const agent of builtInAgents) {
			expect(agent.path, agent.id).toBe(`${BUILTIN_AGENTS_DIR}/${agent.id}.agent.md`)
			// The rendered file has to carry the name the path ends in, or the link lands nowhere.
			expect(builtInAgentFiles.map((file) => file.name), agent.id).toContain(`${agent.id}.agent.md`)
		}
	})

	it('ships the agent every chat answers with until it picks another', () => {
		// The default is an ordinary file, not a state the code invents, so losing it would leave
		// `resolveAgent` with nothing to fall back on.
		expect(builtInAgents.map((agent) => agent.id)).toContain(DEFAULT_AGENT_ID)
	})
})

describe('the built-in system prompt', () => {
	it('ships as a document at the path the tree renders', () => {
		expect(SYSTEM_PROMPT_PATH).toBe('/usr/share/system.md')
		expect(builtInSystemPrompt.length).toBeGreaterThan(500)
	})

	it('stays inside the budget every request pays before any agent speaks', () => {
		// ~500 tokens: the rules a page question depends on, not a manual.
		expect(builtInSystemPrompt.length).toBeLessThan(2_500)
	})
})

describe('the built-in skills', () => {
	it('all parse, with an id, a name and a description', () => {
		expect(builtInSkills.length).toBeGreaterThan(0)
		for (const skill of builtInSkills) {
			expect(skill.id).toMatch(/^[a-z0-9][a-z0-9-]*$/)
			expect(skill.name.trim()).not.toBe('')
			expect(skill.description.trim()).not.toBe('')
			expect(skill.path.endsWith(`/skills/${skill.id}/SKILL.md`)).toBe(true)
			expect(skill.builtIn).toBe(true)		}
	})

	it('all fit the budget: description, largest section and whole body', () => {
		for (const skill of builtInSkills) {
			const text = builtInSkillText(skill.id)
			expect(text, skill.id).toBeDefined()
			const report = skillBudgetReport({ description: skill.description, text: text ?? '' })
			// The findings carry the number and the limit, so a failure says what to shrink.
			expect(report.findings.map((finding) => finding.message), skill.id).toEqual([])
		}
	})

	it('all fit in one block together, which is what a default chat sends', () => {
		const block = describeSkillsBlock(builtInSkills)
		expect(block.omitted).toBe(0)
		expect(block.tokens).toBeLessThanOrEqual(SKILLS_BLOCK_MAX_TOKENS)
	})
})
