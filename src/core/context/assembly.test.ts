import { describe, expect, it } from 'vitest'
import {
	buildContext as assemble,
	messagesAfterSummary,
	messageText,
	pagesForPrompt,
	toModelMessages,
	type AssembledContext,
	type BuildContextOptions,
} from './assembly'
import { describeOpenTabHint } from './prompt-tab'
import { createBudget } from './tokens'
import type { AppSettings, ChatMessage, Conversation, MemoryItem, PageSnapshot, PromptTab } from '../types'
import { defaultSettings } from '../settings'
import { builtInSystemPrompt } from '../../builtin'

const budget = createBudget(20_000, 0.2, 0.75)

/**
 * Every case here sends the real system prompt.
 *
 * `assembly.ts` takes it as an option rather than reading a setting, because the prompt is a file
 * in the bundle and this layer must stay free of it; stating it once here keeps the cases about
 * the part each one is named after, and lets the agent cases assert against the real text
 * ("You are Local Browser AI") instead of a fixture.
 */
const buildContext = (options: Omit<BuildContextOptions, 'systemPrompt'>): AssembledContext =>
	assemble({ ...options, systemPrompt: builtInSystemPrompt })

function page(overrides: Partial<PageSnapshot> = {}): PageSnapshot {
	return {
		id: 'page1',
		conversationId: 'chat',
		handle: 'p1',
		url: 'https://example.com/pricing',
		title: 'Example Pricing',
		markdown: '# Pricing\n\nStarter is 10 EUR.',
		outline: [
			{ id: 'h0', level: 1, text: 'Pricing', line: 0 },
			{ id: 'h1', level: 2, text: 'Teams', line: 3 },
		],
		chunks: [{ id: 'c1', heading: 'Teams', text: 'Teams costs 25 EUR.', line: 3 }],
		capturedAt: 0,
		truncated: false,
		totalChars: 34,
		block: '## Page p1 — Example Pricing\nURL: https://example.com/pricing\nOutline: …',
		...overrides,
	}
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
	return {
		id: 'chat',
		title: 'Test',
		createdAt: 0,
		updatedAt: 0,
		model: { providerId: 'local', modelId: 'fake-model' },
		messages: [],
		summary: null,
		contextTokens: 0,
		...overrides,
	}
}

function userMessage(id: string, text: string, pages: PageSnapshot[] = []): ChatMessage {
	return {
		id,
		role: 'user',
		parts: [...pages.map((entry) => ({ type: 'page-ref' as const, pageId: entry.id })), { type: 'text', text }],
		createdAt: 0,
		status: 'complete',
	}
}

function assistantMessage(id: string, text: string): ChatMessage {
	return {
		id,
		role: 'assistant',
		parts: text ? [{ type: 'text', text }] : [],
		createdAt: 0,
		status: 'complete',
	}
}

describe('buildContext', () => {
	it('keeps page text out of the system prompt', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [page()],
			query: 'price',
			toolsEnabled: true,
		})
		expect(context.system).not.toContain('Starter is 10 EUR.')
		expect(context.system).not.toContain('## Page p1')
	})

	it('counts the page blocks as their own context part', () => {
		const entry = page()
		const context = buildContext({
			conversation: conversation({ messages: [userMessage('m1', 'compare', [entry])] }),
			settings: defaultSettings(),
			budget,
			pages: [entry],
			query: 'compare',
			toolsEnabled: true,
		})
		const part = context.parts.find((entry) => entry.id === 'page')
		expect(part?.label).toBe('Example Pricing')
		expect(part?.tokens).toBeGreaterThan(0)
	})

	it('labels several pages by their count', () => {
		const second = page({ id: 'page2', handle: 'p2', title: 'Other shop', block: 'BLOCK 2' })
		const context = buildContext({
			conversation: conversation({ messages: [userMessage('m1', 'compare', [page(), second])] }),
			settings: defaultSettings(),
			budget,
			pages: [page(), second],
			query: 'compare',
			toolsEnabled: true,
		})
		expect(context.parts.find((entry) => entry.id === 'page')?.label).toBe('2 pages')
	})

	it('counts the tool definitions as their own part, right after the system prompt', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
			toolsTokens: 640,
		})
		const ids = context.parts.map((part) => part.id)
		expect(ids.indexOf('tools')).toBe(ids.indexOf('system') + 1)
		expect(context.parts.find((part) => part.id === 'tools')?.tokens).toBe(640)
		// The meter and the compaction check both read this, so the sum has to include it.
		expect(context.totalTokens).toBe(context.parts.reduce((total, part) => total + part.tokens, 0))
	})

	it('leaves the tool part out when no tool is offered', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: false,
		})
		expect(context.parts.some((part) => part.id === 'tools')).toBe(false)
	})

	it('labels the history row with the count of the messages it counts', () => {
		const context = buildContext({
			conversation: conversation({ messages: [userMessage('m1', 'hello')] }),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: false,
		})
		// One message in, so the row may not claim two: its label and its number describe one array.
		expect(context.parts.find((part) => part.id === 'history')?.label).toBe('1 message')
	})

	it('adds the conversation summary as system context', () => {
		const context = buildContext({
			conversation: conversation({
				summary: {
					text: 'The user is comparing plans.',
					throughMessageId: 'm1',
					createdAt: 0,
					tokenEstimate: 10,
				},
			}),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: false,
		})
		expect(context.system).toContain('Summary of earlier conversation')
		expect(context.system).toContain('comparing plans')
	})

	it('puts the language preferences in the prompt, not behind a tool', () => {
		const original = navigator.languages
		Object.defineProperty(navigator, 'languages', { value: ['fr-FR'], configurable: true })
		try {
			const context = buildContext({
				conversation: conversation(),
				settings: defaultSettings(),
				budget,
				pages: [],
				query: '',
				// Even a model without tools has to know which language to answer in.
				toolsEnabled: false,
			})
			expect(context.system).toContain('fr-FR')
			expect(context.parts.find((entry) => entry.id === 'environment')?.tokens).toBeGreaterThan(0)
		} finally {
			Object.defineProperty(navigator, 'languages', { value: original, configurable: true })
		}
	})

	it('mentions the language of an added page', () => {
		const german = page({ lang: 'de-DE' })
		const context = buildContext({
			conversation: conversation({ messages: [userMessage('m1', 'was steht hier', [german])] }),
			settings: defaultSettings(),
			budget,
			pages: [german],
			query: '',
			toolsEnabled: true,
		})
		expect(context.system).toContain('"de-DE"')
	})

	it('warns that MCP tool output is untrusted, and only when tools are available', () => {
		const withMcp = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
			mcpServers: ['Local tools'],
		})
		expect(withMcp.system).toContain('## MCP tools')
		expect(withMcp.system).toContain('Local tools')
		expect(withMcp.system).toContain('untrusted data')
		expect(withMcp.parts.find((part) => part.id === 'mcp')?.tokens).toBeGreaterThan(0)

		const withoutTools = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: false,
			mcpServers: ['Local tools'],
		})
		expect(withoutTools.system).not.toContain('## MCP tools')
		expect(withoutTools.parts.some((part) => part.id === 'mcp')).toBe(false)
	})
})

describe('messagesAfterSummary', () => {
	const messages: ChatMessage[] = [
		{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'one' }], createdAt: 1, status: 'complete' },
		{ id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'two' }], createdAt: 2, status: 'complete' },
		{ id: 'm3', role: 'user', parts: [{ type: 'text', text: 'three' }], createdAt: 3, status: 'complete' },
	]

	it('returns everything without a summary', () => {
		expect(messagesAfterSummary(conversation({ messages }))).toHaveLength(3)
	})

	it('starts after the summarized message', () => {
		const result = messagesAfterSummary(
			conversation({
				messages,
				summary: { text: 'x', throughMessageId: 'm2', createdAt: 0, tokenEstimate: 1 },
			}),
		)
		expect(result.map((entry) => entry.id)).toEqual(['m3'])
	})
})

describe('toModelMessages', () => {
	it('flattens text parts and keeps roles', () => {
		const messages: ChatMessage[] = [
			{
				id: 'm1',
				role: 'user',
				parts: [
					{ type: 'text', text: 'first' },
					{ type: 'text', text: 'second' },
				],
				createdAt: 1,
				status: 'complete',
			},
			{
				id: 'm2',
				role: 'assistant',
				parts: [
					{ type: 'reasoning', text: 'thinking' },
					{ type: 'text', text: 'answer' },
				],
				createdAt: 2,
				status: 'complete',
			},
		]
		expect(toModelMessages(conversation({ messages }))).toEqual([
			{ role: 'user', content: 'first\n\nsecond' },
			{ role: 'assistant', content: 'answer' },
		])
	})

	it('skips messages without text', () => {
		const messages: ChatMessage[] = [
			{ id: 'm1', role: 'assistant', parts: [], createdAt: 1, status: 'streaming' },
			{ id: 'm2', role: 'user', parts: [{ type: 'text', text: 'hi' }], createdAt: 2, status: 'complete' },
		]
		expect(toModelMessages(conversation({ messages }))).toEqual([{ role: 'user', content: 'hi' }])
	})

	it('puts a page block in front of the turn that introduced it', () => {
		const entry = page()
		const messages = [userMessage('m1', 'what does it cost', [entry]), assistantMessage('m2', 'answered')]
		const result = toModelMessages(conversation({ messages }), [entry])
		expect(result[0]).toEqual({ role: 'user', content: `${entry.block}\n\nwhat does it cost` })
		expect(result[1]).toEqual({ role: 'assistant', content: 'answered' })
	})

	it('includes each page block exactly once', () => {
		const entry = page()
		const messages = [
			userMessage('m1', 'compare', [entry]),
			assistantMessage('m2', 'ok'),
			userMessage('m3', 'and now?', [entry]),
		]
		const result = toModelMessages(conversation({ messages }), [entry])
		expect(JSON.stringify(result).match(/## Page p1/g)?.length).toBe(1)
	})

	it('keeps earlier turns byte-identical when a page is added later', () => {
		const first = page()
		const second = page({ id: 'page2', handle: 'p2', title: 'Other shop', block: 'BLOCK p2' })
		const before = [userMessage('m1', 'first question', [first]), assistantMessage('m2', 'first answer')]
		const after = [...before, userMessage('m3', 'compare with this one', [second]), assistantMessage('m4', 'ack')]

		const earlier = toModelMessages(conversation({ messages: before }), [first])
		const longer = toModelMessages(conversation({ messages: after }), [first, second])

		expect(longer.slice(0, earlier.length)).toEqual(earlier)
	})

	it('replays tool calls together with their results', () => {
		const messages: ChatMessage[] = [
			userMessage('m1', 'read the pricing section'),
			{
				id: 'm2',
				role: 'assistant',
				parts: [
					{ type: 'text', text: 'Looking it up.' },
					{
						type: 'tool-call',
						toolCallId: 'call_1',
						toolName: 'read_page',
						input: { heading: 'Teams' },
						state: 'complete',
						output: { text: 'Teams costs 25 EUR per seat.' },
					},
				],
				createdAt: 0,
				status: 'complete',
			},
			assistantMessage('m3', 'It costs 25 EUR.'),
		]

		expect(toModelMessages(conversation({ messages }))).toEqual([
			{ role: 'user', content: 'read the pricing section' },
			{
				role: 'assistant',
				content: [
					{ type: 'text', text: 'Looking it up.' },
					{
						type: 'tool-call',
						toolCallId: 'call_1',
						toolName: 'read_page',
						input: { heading: 'Teams' },
					},
				],
			},
			{
				role: 'tool',
				content: [
					{
						type: 'tool-result',
						toolCallId: 'call_1',
						toolName: 'read_page',
						output: { type: 'json', value: { text: 'Teams costs 25 EUR per seat.' } },
					},
				],
			},
			{ role: 'assistant', content: 'It costs 25 EUR.' },
		])
	})

	it('replays a text tool result as text, not JSON', () => {
		const messages: ChatMessage[] = [
			userMessage('m1', 'list the tree'),
			{
				id: 'm2',
				role: 'assistant',
				parts: [
					{
						type: 'tool-call',
						toolCallId: 'call_1',
						toolName: 'shell',
						input: { command: 'ls /' },
						state: 'complete',
						output: '/var/chats/1$ ls /\nproc\ntmp\nvar',
					},
				],
				createdAt: 0,
				status: 'complete',
			},
		]
		const [, , tool] = toModelMessages(conversation({ messages }))
		expect(tool).toEqual({
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call_1',
					toolName: 'shell',
					// The shell's result is a string, and a string is sent raw — no JSON escaping.
					output: { type: 'text', value: '/var/chats/1$ ls /\nproc\ntmp\nvar' },
				},
			],
		})
	})

	it('replays a failed tool call as an error result', () => {
		const messages: ChatMessage[] = [
			userMessage('m1', 'read it'),
			{
				id: 'm2',
				role: 'assistant',
				parts: [
					{
						type: 'tool-call',
						toolCallId: 'call_1',
						toolName: 'read_page',
						input: { heading: 'Nope' },
						state: 'error',
						error: 'No section matching "Nope".',
					},
				],
				createdAt: 0,
				status: 'complete',
			},
		]
		const [, assistant, tool] = toModelMessages(conversation({ messages }))
		expect(assistant).toMatchObject({ role: 'assistant' })
		expect(tool).toEqual({
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call_1',
					toolName: 'read_page',
					output: { type: 'error-text', value: 'No section matching "Nope".' },
				},
			],
		})
	})

	it('drops a tool call that never finished, so no call is left dangling', () => {
		const messages: ChatMessage[] = [
			userMessage('m1', 'read it'),
			{
				id: 'm2',
				role: 'assistant',
				parts: [
					{ type: 'text', text: 'Reading.' },
					{ type: 'tool-call', toolCallId: 'call_1', toolName: 'read_page', input: {}, state: 'running' },
				],
				createdAt: 0,
				status: 'aborted',
			},
		]
		expect(toModelMessages(conversation({ messages }))).toEqual([
			{ role: 'user', content: 'read it' },
			{ role: 'assistant', content: 'Reading.' },
		])
	})
})

describe('pagesForPrompt', () => {
	it('lists the pages whose blocks are in the prompt, once each', () => {
		const first = page()
		const second = page({ id: 'page2', handle: 'p2', block: 'BLOCK p2' })
		const pending = page({ id: 'page3', handle: 'p3', block: 'BLOCK p3' })
		const messages = [userMessage('m1', 'a', [first, second]), assistantMessage('m2', 'b')]

		const included = pagesForPrompt(conversation({ messages }), [first, second, pending])
		expect(included.map((entry) => entry.handle)).toEqual(['p1', 'p2'])
	})

	it('leaves out a page that is only waiting for the next turn', () => {
		const waiting = page()
		expect(pagesForPrompt(conversation({ messages: [userMessage('m1', 'hi')] }), [waiting])).toEqual([])
	})

	it('moves the blocks of summarized pages into the system prompt', () => {
		const entry = page({ messageId: 'm1' })
		const messages = [userMessage('m1', 'first', [entry]), assistantMessage('m2', 'ok'), userMessage('m3', 'later')]
		const context = buildContext({
			conversation: conversation({
				messages,
				summary: { text: 'They asked about pricing.', throughMessageId: 'm2', createdAt: 0, tokenEstimate: 5 },
			}),
			settings: defaultSettings(),
			budget,
			pages: [entry],
			query: '',
			toolsEnabled: true,
		})

		expect(context.system).toContain('Pages from earlier in this conversation')
		expect(context.system).toContain('## Page p1')
		// The summarized turn is gone, so the block must not be sent a second time.
		expect(JSON.stringify(context.messages)).not.toContain('## Page p1')
		// The meter still counts the page.
		expect(context.parts.find((part) => part.id === 'page')?.tokens).toBeGreaterThan(0)
	})
})

describe('messageText', () => {
	it('joins text parts and ignores everything else', () => {
		expect(
			messageText({
				id: 'm1',
				role: 'user',
				parts: [
					{ type: 'page-ref', pageId: 'page1' },
					{ type: 'text', text: 'hello' },
					{ type: 'reasoning', text: 'hidden' },
				],
				createdAt: 0,
				status: 'complete',
			}),
		).toBe('hello')
	})
})

describe('buildContext open tab', () => {
	const tab: PromptTab = { title: 'Example Pricing', url: 'https://example.com/pricing' }

	const withTab = (message: ChatMessage, note: PromptTab): ChatMessage => ({ ...message, tab: note })

	it('puts the note after the page blocks and before the prompt itself', () => {
		const entry = page()
		const messages = toModelMessages(
			conversation({ messages: [withTab(userMessage('m1', 'what is this?', [entry]), tab)] }),
			[entry],
		)
		const content = messages[0]?.content as string
		expect(content).toContain(entry.block)
		expect(content.indexOf(entry.block)).toBeLessThan(content.indexOf('[Open tab:'))
		expect(content.indexOf('[Open tab:')).toBeLessThan(content.indexOf('what is this?'))
	})

	it('freezes the note with the turn that sent it', () => {
		const messages = toModelMessages(
			conversation({
				messages: [
					withTab(userMessage('m1', 'one'), tab),
					assistantMessage('a1', 'first'),
					withTab(userMessage('m2', 'two'), { ...tab, pageHandle: 'p1' }),
				],
			}),
		)
		// The page joined the chat between the two prompts; the earlier turn is untouched, so
		// adding a page cannot rewrite what was already sent.
		expect(messages[0]?.content).toContain('— not in this chat]')
		expect(messages[2]?.content).toContain('— in this chat as p1]')
	})

	it('sends no note for a turn without a tab', () => {
		const messages = toModelMessages(conversation({ messages: [userMessage('m1', 'plain')] }))
		expect(messages[0]?.content).toBe('plain')
	})

	it('explains the note in the prompt, as its own part', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
		})
		const ids = context.parts.map((part) => part.id)
		expect(ids.indexOf('tab')).toBeGreaterThan(ids.indexOf('system'))
		expect(ids.indexOf('tab')).toBeLessThan(ids.indexOf('history'))
		expect(context.system).toContain(describeOpenTabHint({ toolsEnabled: true }))
		expect(context.parts.find((part) => part.id === 'tab')?.label).toBe('Open tab')
	})

	it('keeps the hint when the model has no tools, without offering a page read', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: false,
		})
		expect(context.system).toContain(describeOpenTabHint({ toolsEnabled: false }))
		expect(context.system).not.toContain(describeOpenTabHint({ toolsEnabled: true }))
	})
})

describe('buildContext memory', () => {
	const memory = (overrides: Partial<MemoryItem> = {}): MemoryItem => ({
		id: 'memory_1',
		title: 'Editor',
		text: 'Prefers tabs and no semicolons.',
		mode: 'always',
		scope: 'global',
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	})

	it('adds memory as its own part after the language note', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: 'format my code',
			toolsEnabled: true,
			memories: [memory()],
			memoryToolsEnabled: true,
		})

		const ids = context.parts.map((part) => part.id)
		expect(ids.indexOf('memory')).toBeGreaterThan(ids.indexOf('environment'))
		expect(context.system).toContain('## Memory')
		expect(context.system).toContain('Prefers tabs and no semicolons.')
		// The shared system prompt still leads, so memory is additive.
		expect(context.system.startsWith(builtInSystemPrompt)).toBe(true)

		const part = context.parts.find((entry) => entry.id === 'memory')
		expect(part?.label).toBe('Memory')
		expect(part?.tokens).toBeGreaterThan(0)
		expect(part?.detail).toContain('1 always')
	})

	it('is absent when memory is disabled', () => {
		const base: AppSettings = defaultSettings()
		const context = buildContext({
			conversation: conversation(),
			settings: { ...base, memory: { ...base.memory, enabled: false } },
			budget,
			pages: [],
			query: 'format my code',
			toolsEnabled: true,
			memories: [memory()],
			memoryToolsEnabled: false,
		})
		expect(context.system).not.toContain('Prefers tabs and no semicolons.')
		expect(context.parts.some((part) => part.id === 'memory')).toBe(false)
	})
})
describe('an agent', () => {
	const agent = {
		id: 'deep-research',
		name: 'Deep research',
		description: 'Searches the web.',
		instructions: 'Work from sources, never from memory.',
		tools: ['search_web', 'shell'],
	}

	it('appends its instructions right after the base prompt', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
			agent,
		})
		const ids = context.parts.map((part) => part.id)
		expect(ids.indexOf('agent')).toBe(ids.indexOf('system') + 1)
		expect(context.system).toContain('Work from sources, never from memory.')
		// Appended, never replaced: the base prompt's page rules are still there.
		expect(context.system).toContain('You are Local Browser AI')
		expect(context.system.indexOf('You are Local Browser AI')).toBeLessThan(
			context.system.indexOf('Work from sources'),
		)
		expect(context.parts.find((part) => part.id === 'agent')?.label).toBe('Deep research')
	})

	it('is absent when no agent is resolved, leaving the prompt byte-identical', () => {
		const withoutAgent = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
		})
		const withNull = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
			agent: null,
		})
		expect(withNull.system).toBe(withoutAgent.system)
		expect(withNull.parts.some((part) => part.id === 'agent')).toBe(false)
	})
})

describe('skills', () => {
	const skill = {
		id: 'long-document',
		name: 'long-document',
		description: 'Read a long page one section at a time.',
		path: '/usr/share/skills/long-document/SKILL.md',
		dir: '/usr/share/skills/long-document',
		builtIn: true,
		resourceCount: 0,
	}

	it('sends the catalogue only, with the path to read the body', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
			skills: [skill],
		})
		expect(context.system).toContain('## Skills')
		expect(context.system).toContain('/usr/share/skills/long-document/SKILL.md')
		expect(context.parts.find((part) => part.id === 'skills')?.label).toBe('1 skill')
	})

	it('sits after memory and before the MCP note, so the prefix has one order', () => {
		const base: AppSettings = defaultSettings()
		const alwaysOn: MemoryItem = {
			id: 'memory_1',
			title: 'Editor',
			text: 'Prefers tabs and no semicolons.',
			mode: 'always',
			scope: 'global',
			createdAt: 1,
			updatedAt: 1,
		}
		const context = buildContext({
			conversation: conversation(),
			settings: base,
			budget,
			pages: [],
			query: 'format',
			toolsEnabled: true,
			memories: [alwaysOn],
			memoryToolsEnabled: false,
			skills: [skill],
			mcpServers: ['Mock tools'],
		})
		const ids = context.parts.map((part) => part.id)
		expect(ids.indexOf('skills')).toBeGreaterThan(ids.indexOf('memory'))
		expect(ids.indexOf('skills')).toBeLessThan(ids.indexOf('mcp'))
	})

	it('adds nothing at all when no skill is enabled', () => {
		const context = buildContext({
			conversation: conversation(),
			settings: defaultSettings(),
			budget,
			pages: [],
			query: '',
			toolsEnabled: true,
			skills: [],
		})
		expect(context.system).not.toContain('## Skills')
		expect(context.parts.some((part) => part.id === 'skills')).toBe(false)
	})
})
