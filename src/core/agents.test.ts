import { describe, expect, it } from 'vitest'
import {
	agentIdFromPath,
	agentSteps,
	effectiveBuiltInTools,
	findAgent,
	parseAgentFile,
	resolveAgent,
	resolveAgentId,
	type AgentDefinition,
} from './agents'
import { defaultSettings } from './settings'

const RESEARCH = `---
name: Deep research
description: Searches the web and cites its sources.
tools: search_web, read_page, shell
max-steps: 8
---

Work from sources, never from memory.
`

describe('parseAgentFile', () => {
	it('takes the id from the file name and the rest from the frontmatter', () => {
		const agent = parseAgentFile('src/builtin/agents/deep-research.agent.md', RESEARCH)
		expect(agent.id).toBe('deep-research')
		expect(agent.name).toBe('Deep research')
		expect(agent.description).toBe('Searches the web and cites its sources.')
		expect(agent.tools).toEqual(['search_web', 'read_page', 'shell'])
		expect(agent.maxSteps).toBe(8)
		expect(agent.instructions).toBe('Work from sources, never from memory.')
	})

	it('falls back to the id for a file with no name, so it still lists', () => {
		const agent = parseAgentFile('./agents/plain.agent.md', 'Read the page and answer.')
		expect(agent.name).toBe('plain')
		// No `tools` key is not an empty list: it is "no restriction", so the agent takes every
		// tool the user turned on — including one a later build adds.
		expect(agent.tools).toBeUndefined()
		expect(agent.maxSteps).toBeUndefined()
	})

	it('reads an empty tools key as no tool at all, which is not the same as omitting it', () => {
		expect(parseAgentFile('quiet.agent.md', '---\ntools:\n---\nBody').tools).toEqual([])
	})

	it('ignores a step cap that is not a positive number', () => {
		const agent = parseAgentFile('a.agent.md', '---\nmax-steps: lots\n---\nBody')
		expect(agent.maxSteps).toBeUndefined()
	})

	it('caps an absurd step count rather than trusting it', () => {
		const agent = parseAgentFile('a.agent.md', '---\nmax-steps: 900\n---\nBody')
		expect(agent.maxSteps).toBe(20)
	})
})

describe('agentIdFromPath', () => {
	it('drops the suffix and the directory', () => {
		expect(agentIdFromPath('./agents/deep-research.agent.md')).toBe('deep-research')
		expect(agentIdFromPath('/abs/path/x.agent.md')).toBe('x')
	})

	it('still names a file that was hand-written without the suffix', () => {
		expect(agentIdFromPath('~/agents/notes.md')).toBe('notes')
	})
})

describe('effectiveBuiltInTools', () => {
	const agent = (tools: string[]): AgentDefinition => ({
		id: 'a',
		name: 'A',
		description: '',
		instructions: '',
		tools,
	})

	it('offers the user’s set when no agent is chosen', () => {
		const settings = defaultSettings()
		expect(effectiveBuiltInTools(settings, null)).toEqual(effectiveBuiltInTools(settings))
	})

	it('offers the user’s set to an agent that names no tools, so the default agent narrows nothing', () => {
		const settings = defaultSettings()
		const unrestricted: AgentDefinition = { id: 'ask', name: 'Ask', description: '', instructions: '' }
		expect(effectiveBuiltInTools(settings, unrestricted)).toEqual(effectiveBuiltInTools(settings))
	})

	it('intersects rather than grants: an agent cannot switch on a tool the user turned off', () => {
		const settings = defaultSettings()
		settings.tools.enabled = ['shell']
		expect(effectiveBuiltInTools(settings, agent(['shell', 'search_web']))).toEqual(['shell'])
	})

	it('subtracts what the agent does not list', () => {
		const settings = defaultSettings()
		const narrowed = effectiveBuiltInTools(settings, agent(['shell']))
		expect(narrowed).toEqual(['shell'])
	})

	it('keeps the memory tools out while memory is off, whatever the agent lists', () => {
		const settings = defaultSettings()
		settings.memory.enabled = false
		expect(effectiveBuiltInTools(settings, agent(['remember', 'recall', 'shell']))).toEqual(['shell'])
	})
})

describe('agentSteps', () => {
	const agent = (maxSteps?: number): AgentDefinition => ({
		id: 'a',
		name: 'A',
		description: '',
		instructions: '',
		tools: [],
		maxSteps,
	})

	it('uses the user’s cap when the agent asks for nothing', () => {
		expect(agentSteps(agent(), 4)).toBe(4)
		expect(agentSteps(null, 4)).toBe(4)
	})

	it('lets an agent ask for fewer steps', () => {
		expect(agentSteps(agent(2), 6)).toBe(2)
	})

	it('never lets an agent raise the user’s ceiling', () => {
		expect(agentSteps(agent(12), 4)).toBe(4)
	})
})

describe('findAgent', () => {
	const agents: AgentDefinition[] = [
		{ id: 'a', name: 'A', description: '', instructions: '', tools: [] },
		{ id: 'b', name: 'B', description: '', instructions: '', tools: [] },
	]

	it('resolves an id and treats a missing one as the base prompt', () => {
		expect(findAgent(agents, 'b')?.name).toBe('B')
		expect(findAgent(agents, 'gone')).toBeNull()
		expect(findAgent(agents, null)).toBeNull()
	})
})

describe('resolveAgent', () => {
	const ask: AgentDefinition = { id: 'ask', name: 'Ask', description: '', instructions: 'Answer it.' }
	const research: AgentDefinition = {
		id: 'deep-research',
		name: 'Deep research',
		description: '',
		instructions: 'Search.',
		tools: ['search_web'],
	}
	const catalogue = [ask, research]

	it('answers with the default agent when the chat never chose one', () => {
		expect(resolveAgent(catalogue, null)?.id).toBe('ask')
		expect(resolveAgent(catalogue, undefined)?.id).toBe('ask')
	})

	it('keeps the agent the chat names', () => {
		expect(resolveAgent(catalogue, 'deep-research')?.id).toBe('deep-research')
	})

	it('falls back to the default when the named agent is gone, rather than answering with none', () => {
		expect(resolveAgent(catalogue, 'deleted')?.id).toBe('ask')
	})

	it('reports nothing only when the catalogue holds no default at all', () => {
		expect(resolveAgent([research], 'deleted')).toBeNull()
	})

	it('names the one id a choice stores, so null never means two things', () => {
		expect(resolveAgentId(catalogue, null)).toBe('ask')
		expect(resolveAgentId(catalogue, 'deep-research')).toBe('deep-research')
	})
})
