import { describe, expect, it } from 'vitest'
import type { ProviderSettings } from './types'
import {
	SETTINGS_VERSION,
	defaultSettings,
	defaultSystemPrompt,
	enabledBuiltInTools,
	hasEnabledTools,
	legacySystemPrompts,
	normalizeSettings,
	resolveDefaultModel,
} from './settings'

const mcpServer = (overrides: Record<string, unknown> = {}) => ({
	id: 'mcp_1',
	label: 'Local tools',
	url: 'http://127.0.0.1:9000/mcp',
	headers: {},
	enabled: true,
	autoApprove: false,
	autoApproveTools: [],
	disabledTools: [],
	stripOrigin: false,
	...overrides,
})

describe('normalizeSettings', () => {
	it('falls back to defaults for garbage input', () => {
		const settings = normalizeSettings('nope')
		expect(settings.version).toBe(SETTINGS_VERSION)
		expect(settings.providers).toEqual([])
		expect(settings.defaultModel).toBeNull()
	})

	it('adds the system prompt when an older store did not have one', () => {
		const stored: Record<string, unknown> = { ...defaultSettings() }
		delete stored.systemPrompt
		const settings = normalizeSettings(stored)
		expect(settings.systemPrompt.length).toBeGreaterThan(20)
	})

	it('replaces a stored prompt that only repeats a default an earlier build shipped', () => {
		// The prompt and the code that acts on it ship together, so a copy nobody edited follows
		// the build: the old text told the model `cat` prints a whole page, which it never did.
		const previous = legacySystemPrompts[0]
		expect(previous).toBeDefined()
		const settings = normalizeSettings({ ...defaultSettings(), systemPrompt: previous })
		expect(settings.systemPrompt).toBe(defaultSystemPrompt)
		expect(settings.systemPrompt).not.toBe(previous)
	})

	it('keeps a system prompt the user edited', () => {
		const mine = 'You are a terse assistant. Answer in one sentence.'
		const settings = normalizeSettings({ ...defaultSettings(), systemPrompt: mine })
		expect(settings.systemPrompt).toBe(mine)
	})

	it('ships with no provider, so the panel asks for one', () => {
		const settings = normalizeSettings({ ...defaultSettings() })
		expect(settings.providers).toEqual([])
		expect(settings.defaultModel).toBeNull()
	})

	it('keeps a configured provider and its default model', () => {
		const stored = {
			...defaultSettings(),
			providers: [
				{
					id: 'local',
					label: 'Local',
					baseURL: 'http://localhost:9931/v1',
					models: ['llama'],
				},
			],
			defaultModel: { providerId: 'local', modelId: 'llama' },
		}
		const settings = normalizeSettings(stored)
		expect(settings.providers.map((provider) => provider.id)).toEqual(['local'])
		expect(settings.defaultModel).toEqual({ providerId: 'local', modelId: 'llama' })
	})

	it('re-adds built-in prompt templates that were removed or edited away', () => {
		const stored = { ...defaultSettings(), promptTemplates: [] }
		const settings = normalizeSettings(stored)
		expect(settings.promptTemplates.map((template) => template.id)).toContain('summarize-page')
	})

	it('ignores an unknown provider key instead of resetting the document', () => {
		const stored = {
			...defaultSettings(),
			providers: [{ id: 'weird', kind: 'wat', label: 'Weird', models: [] }],
		}
		const settings = normalizeSettings(stored)
		// The schema has no `kind`, so the extra key is stripped and the entry — with the rest of
		// the document — survives, rather than one unknown field failing the whole parse.
		expect(settings.providers.map((provider) => provider.id)).toEqual(['weird'])
		expect(settings.providers[0]).not.toHaveProperty('kind')
	})

	it('drops unknown tool ids', () => {
		const stored = {
			...defaultSettings(),
			tools: { enabled: ['get_selection', 'does_not_exist'], autoApprove: ['nope'] },
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.enabled).toEqual(['get_selection'])
		expect(settings.tools.autoApprove).toEqual([])
	})

	it('respects a tool the user turned off', () => {
		const stored = {
			...defaultSettings(),
			tools: { enabled: ['get_selection'], autoApprove: [] },
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.enabled).toEqual(['get_selection'])
	})

	it('clears the default model when its provider is gone', () => {
		const stored = {
			...defaultSettings(),
			defaultModel: { providerId: 'ghost', modelId: 'x' },
		}
		const settings = normalizeSettings(stored)
		expect(settings.defaultModel).toBeNull()
	})

	it('clamps nothing silently: it rejects out-of-range numbers', () => {
		const stored = {
			...defaultSettings(),
			context: { ...defaultSettings().context, compactionThreshold: 0.2 },
		}
		// Out of range means the whole object is rejected, which keeps invalid values out.
		expect(normalizeSettings(stored).context.compactionThreshold).toBe(0.75)
	})

	it('fills in a missing submit key with the default', () => {
		const stored = { ...defaultSettings(), ui: { theme: 'dark' } }
		const settings = normalizeSettings(stored)
		expect(settings.ui).toEqual({ theme: 'dark', submitKey: 'enter', fontSize: 'medium' })
	})

	it('keeps the math flag the user chose', () => {
		const stored = { ...defaultSettings(), rendering: { math: false } }
		expect(normalizeSettings(stored).rendering).toEqual({ math: false })
	})

	it('falls back to math on when the flag is malformed', () => {
		const stored = { ...defaultSettings(), rendering: { math: 'yes' } }
		expect(normalizeSettings(stored).rendering).toEqual({ math: true })
	})

	it('defaults the font size to medium', () => {
		expect(defaultSettings().ui.fontSize).toBe('medium')
	})

	it('keeps the font size the user chose', () => {
		const stored = { ...defaultSettings(), ui: { ...defaultSettings().ui, fontSize: 'large' } }
		expect(normalizeSettings(stored).ui.fontSize).toBe('large')
	})

	it('falls back to medium for an unknown font size without resetting the document', () => {
		const stored = {
			...defaultSettings(),
			ui: { ...defaultSettings().ui, fontSize: 'gigantic' },
		}
		const settings = normalizeSettings(stored)
		expect(settings.ui.fontSize).toBe('medium')
		expect(settings.tools.enabled).toEqual(defaultSettings().tools.enabled)
	})

	it('keeps MCP servers across normalization, including a disabled one', () => {
		const stored = {
			...defaultSettings(),
			tools: { enabled: [], autoApprove: [], mcp: [mcpServer(), mcpServer({ id: 'mcp_2', enabled: false })] },
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.mcp.map((server) => server.id)).toEqual(['mcp_1', 'mcp_2'])
		expect(settings.tools.mcp[1]?.enabled).toBe(false)
		expect(settings.tools.mcp[0]?.headers).toEqual({})
	})

	it('defaults the Origin opt-in to off when the field is missing', () => {
		const { stripOrigin: _omitted, ...withoutStripOrigin } = mcpServer()
		const stored = {
			...defaultSettings(),
			tools: { enabled: [], autoApprove: [], mcp: [withoutStripOrigin] },
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.mcp[0]?.stripOrigin).toBe(false)
	})

	it('defaults a missing per-tool auto-approve list to none approved', () => {
		const { autoApproveTools: _omitted, ...withoutAutoApproveTools } = mcpServer()
		const stored = {
			...defaultSettings(),
			tools: { enabled: [], autoApprove: [], mcp: [withoutAutoApproveTools] },
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.mcp[0]?.autoApproveTools).toEqual([])
	})

	it('keeps the per-tool auto-approve list of a server', () => {
		const stored = {
			...defaultSettings(),
			tools: { enabled: [], autoApprove: [], mcp: [mcpServer({ autoApproveTools: ['echo'] })] },
		}
		expect(normalizeSettings(stored).tools.mcp[0]?.autoApproveTools).toEqual(['echo'])
	})

	it('drops a malformed MCP server without resetting the rest of the document', () => {
		const stored = {
			...defaultSettings(),
			tools: {
				enabled: ['get_selection'],
				autoApprove: [],
				mcp: [
					mcpServer(),
					{ id: 'broken', label: 'Broken', url: 'file:///tmp/tools.sock' },
					{ label: 'No id', url: 'http://localhost/mcp' },
				],
			},
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.mcp.map((server) => server.id)).toEqual(['mcp_1'])
		expect(settings.tools.enabled).toEqual(['get_selection'])
		expect(settings.promptTemplates.length).toBeGreaterThan(0)
	})

	it('drops duplicate MCP server ids', () => {
		const stored = {
			...defaultSettings(),
			tools: { enabled: [], autoApprove: [], mcp: [mcpServer(), mcpServer({ label: 'Duplicate' })] },
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.mcp).toHaveLength(1)
		expect(settings.tools.mcp[0]?.label).toBe('Local tools')
	})
})

describe('memory settings', () => {
	it('enables memory by default with a bounded budget', () => {
		const settings = defaultSettings()
		expect(settings.memory).toEqual({ enabled: true, injectShare: 0.15, autoLimit: 3 })
		expect(settings.tools.enabled).toContain('remember')
		expect(settings.tools.enabled).toContain('recall')
		// Creating is auto-approved by the tool; updating an existing memory asks.
		expect(settings.tools.autoApprove).not.toContain('remember')
		expect(settings.tools.autoApprove).toContain('recall')
	})

	it('keeps the rest of the document when the stored memory policy is malformed', () => {
		const stored = {
			...defaultSettings(),
			memory: { enabled: 'yes', injectShare: 9, autoLimit: -3 },
		}
		const settings = normalizeSettings(stored)
		expect(settings.tools.enabled).toEqual(defaultSettings().tools.enabled)
		expect(settings.memory).toEqual(defaultSettings().memory)
	})

	it('salvages the valid fields of a partially broken memory policy', () => {
		const stored = { ...defaultSettings(), memory: { enabled: false, injectShare: 9 } }
		const settings = normalizeSettings(stored)
		expect(settings.memory.enabled).toBe(false)
		expect(settings.memory.injectShare).toBe(0.15)
	})
})

describe('hasEnabledTools', () => {
	it('counts built-in tools and enabled MCP servers', () => {
		expect(hasEnabledTools(defaultSettings())).toBe(true)

		const withoutBuiltIns = {
			...defaultSettings(),
			tools: { enabled: [], autoApprove: [], mcp: [] },
		}
		expect(hasEnabledTools(withoutBuiltIns)).toBe(false)

		const mcpOnly = {
			...withoutBuiltIns,
			tools: { ...withoutBuiltIns.tools, mcp: [mcpServer()] },
		}
		expect(hasEnabledTools(mcpOnly)).toBe(true)

		const mcpDisabled = {
			...withoutBuiltIns,
			tools: { ...withoutBuiltIns.tools, mcp: [mcpServer({ enabled: false })] },
		}
		expect(hasEnabledTools(mcpDisabled)).toBe(false)
	})

	it('ignores the memory tools when memory is turned off', () => {
		const memoryOnly = {
			...defaultSettings(),
			memory: { ...defaultSettings().memory, enabled: false },
			tools: { enabled: ['remember', 'recall'], autoApprove: [], mcp: [] },
		}
		expect(hasEnabledTools(memoryOnly)).toBe(false)
		expect(enabledBuiltInTools(memoryOnly)).toEqual([])

		const withPageTools = {
			...memoryOnly,
			tools: { ...memoryOnly.tools, enabled: ['remember', 'recall', 'read_page'] },
		}
		expect(enabledBuiltInTools(withPageTools)).toEqual(['read_page'])
	})
})

describe('resolveDefaultModel', () => {
	const local = (models: string[]): ProviderSettings => ({ id: 'local', label: 'Local', models })
	const other = (models: string[]): ProviderSettings => ({ id: 'other', label: 'Other', models })

	it('takes an explicit choice the provider still offers', () => {
		expect(
			resolveDefaultModel(
				[local(['a', 'b'])],
				{ providerId: 'local', modelId: 'a' },
				{ providerId: 'local', modelId: 'b' },
			),
		).toEqual({ providerId: 'local', modelId: 'b' })
	})

	it('ignores a request for a model nobody offers', () => {
		expect(
			resolveDefaultModel(
				[local(['a'])],
				{ providerId: 'local', modelId: 'a' },
				{ providerId: 'local', modelId: 'gone' },
			),
		).toEqual({ providerId: 'local', modelId: 'a' })
	})

	it('keeps the current default when no choice was asked for', () => {
		expect(resolveDefaultModel([local(['a']), other(['b'])], { providerId: 'other', modelId: 'b' }, null)).toEqual({
			providerId: 'other',
			modelId: 'b',
		})
	})

	it('re-defaults when the current model is no longer offered', () => {
		expect(resolveDefaultModel([local(['a', 'b'])], { providerId: 'local', modelId: 'removed' })).toEqual({
			providerId: 'local',
			modelId: 'a',
		})
		// The provider itself is gone, so its model cannot survive either.
		expect(resolveDefaultModel([other(['b'])], { providerId: 'local', modelId: 'a' })).toEqual({
			providerId: 'other',
			modelId: 'b',
		})
	})

	it('falls back to the first provider that offers any model', () => {
		expect(resolveDefaultModel([local([]), other(['b']), local(['c'])], null)).toEqual({
			providerId: 'other',
			modelId: 'b',
		})
	})

	it('has no default when nothing is offered', () => {
		expect(resolveDefaultModel([local([])], null)).toBeNull()
		expect(resolveDefaultModel([], null)).toBeNull()
	})
})
