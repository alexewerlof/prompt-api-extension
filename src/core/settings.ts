import { z } from 'zod'
import type {
	AppSettings,
	FontSize,
	ModelRef,
	PromptTemplate,
	ProviderSettings,
	RenderingSettings,
	ThinkingSelection,
	ToolSettings,
	UiSettings,
} from './types'
import { isHttpUrl } from './mcp'

/** Version of the settings document this build writes. A document at any other version is
 * replaced by the defaults: this build does not migrate older shapes. */
export const SETTINGS_VERSION = 16

/**
 * Text sizes offered for the panel, mirroring Chrome's own font-size setting. `medium`
 * leaves every `--text-*` token at its designed pixel value.
 */
export const FONT_SIZES = ['very-small', 'small', 'medium', 'large', 'very-large'] as const
export const DEFAULT_FONT_SIZE: FontSize = 'medium'

/**
 * Multiplier applied to the type scale in `tokens.css`. Chrome's own ladder runs from 9px to
 * 24px on a 16px base, which is far too aggressive around a 13px panel, so the steps are
 * gentler while keeping `medium` exactly as designed.
 */
export const FONT_SIZE_SCALES: Record<FontSize, number> = {
	'very-small': 0.75,
	small: 0.85,
	medium: 1,
	large: 1.25,
	'very-large': 1.5,
}

const modelRefSchema = z.object({
	providerId: z.string(),
	modelId: z.string(),
})

const thinkingSchema = z.object({
	level: z.enum(['off', 'auto', 'low', 'medium', 'high']),
})

const modelModalitySchema = z.enum(['text', 'image', 'audio', 'video'])

const modelDetailsSchema = z.object({
	id: z.string().min(1),
	label: z.string().optional(),
	contextWindow: z.number().int().positive().optional(),
	maxOutputTokens: z.number().int().positive().optional(),
	inputModalities: z.array(modelModalitySchema).optional(),
	outputModalities: z.array(modelModalitySchema).optional(),
	state: z.enum(['loaded', 'unloaded']).optional(),
})

const providerSchema = z.object({
	id: z.string().min(1),
	label: z.string().min(1),
	baseURL: z.string().optional(),
	apiKey: z.string().optional(),
	headers: z.record(z.string(), z.string()).optional(),
	models: z.array(z.string()),
	// Added without a version bump: both are optional, and an older store simply has neither.
	modelDetails: z.array(modelDetailsSchema).optional().catch(undefined),
	modelThinking: z.record(z.string(), thinkingSchema).optional().catch(undefined),
	contextWindowOverride: z.number().int().positive().optional(),
	maxOutputTokensOverride: z.number().int().positive().optional(),
})

const promptTemplateSchema = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	description: z.string().optional(),
	prompt: z.string(),
	builtIn: z.boolean().optional(),
})

/**
 * Defaults are permissive on purpose: a server missing an optional field is filled in rather
 * than rejected, so one partial entry cannot reset the whole settings document.
 */
const mcpServerSchema = z.object({
	id: z.string().min(1),
	label: z.string().trim().min(1).max(80),
	url: z.string().trim().max(2048).refine(isHttpUrl, 'Enter an http:// or https:// URL.'),
	headers: z.record(z.string(), z.string()).default({}),
	enabled: z.boolean().default(false),
	autoApprove: z.boolean().default(false),
	autoApproveTools: z.array(z.string()).default([]),
	disabledTools: z.array(z.string()).default([]),
	stripOrigin: z.boolean().default(false),
})

const renderingSettingsSchema = z.object({
	math: z.boolean(),
})

const fontSizeSchema = z.enum(FONT_SIZES)

const uiSettingsSchema = z.object({
	theme: z.enum(['system', 'light', 'dark']),
	submitKey: z.enum(['enter', 'mod+enter']),
	fontSize: fontSizeSchema,
})

export const settingsSchema = z.object({
	version: z.literal(SETTINGS_VERSION),
	providers: z.array(providerSchema),
	defaultModel: modelRefSchema.nullable(),
	context: z.object({
		compactionThreshold: z.number().min(0.5).max(0.95),
		keepRecentTurns: z.number().int().min(1).max(20),
		outputReserveRatio: z.number().min(0.05).max(0.5),
		maxToolSteps: z.number().int().min(1).max(20),
		stepLimitEnabled: z.boolean(),
		timeLimitEnabled: z.boolean(),
		maxRunSeconds: z.number().int().min(10).max(600),
	}),
	tools: z.object({
		enabled: z.array(z.string()),
		autoApprove: z.array(z.string()),
		mcp: z.array(mcpServerSchema).default([]),
	}),
	promptTemplates: z.array(promptTemplateSchema),
	// Added in v7; a store written before it existed gets the defaults.
	rendering: renderingSettingsSchema.default({ math: true }),
	ui: uiSettingsSchema,
})

export const READ_ONLY_TOOL_IDS = ['read_page', 'get_selection', 'shell', 'search_web'] as const

export const ACTION_TOOL_IDS = ['remember'] as const

/**
 * Every built-in tool id. Membership and bulk writes only: the surfaces list tools in the
 * order `TOOL_DEFINITIONS` declares, which lives in the browser layer and cannot be imported
 * here.
 */
export const BUILT_IN_TOOL_IDS: readonly string[] = [...READ_ONLY_TOOL_IDS, ...ACTION_TOOL_IDS]

export const builtInPromptTemplates: PromptTemplate[] = [
	{
		id: 'summarize-page',
		name: 'Summarize page',
		description: 'A structured summary of the pages in this chat',
		prompt: 'Summarize the pages added to this chat. Lead with a one-sentence description, then give key points as a short list. Keep it under 200 words.',
		builtIn: true,
	},
	{
		id: 'key-points',
		name: 'Key points',
		description: 'Extract the takeaways and supporting evidence',
		prompt: 'List the key takeaways from the pages added to this chat. For each one, cite the page handle and section heading it comes from, and say why it matters.',
		builtIn: true,
	},
	{
		id: 'explain-selection',
		name: 'Explain selection',
		description: 'Explain the selected text in plain language',
		prompt: 'Explain the following selection in plain language, then say what its practical consequences are:\n\n',
		builtIn: true,
	},
	{
		id: 'critique',
		name: 'Critique argument',
		description: 'Find weak claims, missing evidence and counter-arguments',
		prompt: 'Critique the argument in the page added to this chat. Separate claims that are well supported from claims that are not, and name the strongest counter-argument.',
		builtIn: true,
	},
	{
		id: 'find-in-page',
		name: 'Find in page',
		description: 'Locate a specific detail on the page',
		prompt: 'Search the pages added to this chat for: ',
		builtIn: true,
	},
	{
		id: 'compare',
		name: 'Compare pages',
		description: 'Compare what several added pages say',
		prompt: 'Compare every page added to this chat, and call out agreements, contradictions and gaps. Read each one at the path its block names — `toc -s "## Heading" <path>` for a section — and search them all at once with `grep -C 2 "phrase" .`.',
		builtIn: true,
	},
]

/**
 * The system prompt is deliberately **not** a setting.
 *
 * It ships as `src/vfs/usr/share/system.md` and is rendered at `/usr/share/system.md`, because it is a
 * contract with the code that acts on it — a page is a file, read it with `toc` — rather than a
 * preference. An agent appends its own paragraph to it (`src/core/agents.ts`), and nothing removes
 * a line of it, so a stored copy could only be a stale second answer to what the model is told.
 * Settings → Context links to the file instead of editing it.
 */
export const defaultSettings = (): AppSettings => ({
	version: SETTINGS_VERSION,
	providers: [],
	defaultModel: null,
	context: {
		compactionThreshold: 0.75,
		keepRecentTurns: 4,
		outputReserveRatio: 0.2,
		// Four is one wrong flag plus the real call plus the answer, which leaves no room for the
		// retry a small model actually makes — measured, a `grep -r` refused as an unknown option
		// spent three steps and ended at the cap with no answer at all. Six covers the detour,
		// and an agent may still ask for fewer (`agentSteps` clamps, never raises).
		maxToolSteps: 6,
		// Both bounds ship on: a stuck loop is the failure this harness exists to survive, so the
		// protection is the default and turning it off is a deliberate act with a warning.
		stepLimitEnabled: true,
		timeLimitEnabled: true,
		// A minute is long enough for a real tool loop on a slow local model and short enough that a
		// stuck one is noticed while the user is still watching the panel.
		maxRunSeconds: 60,
	},
	tools: {
		enabled: [...READ_ONLY_TOOL_IDS, ...ACTION_TOOL_IDS],
		autoApprove: [...READ_ONLY_TOOL_IDS],
		mcp: [],
	},
	promptTemplates: builtInPromptTemplates,
	rendering: {
		// Math is a correctness issue rather than a nicety, so it is on unless turned off.
		// Syntax highlighting has no switch: it is one small chunk that every answer with a
		// code block needs (see `useMarkdownPlugins`).
		math: true,
	},
	ui: {
		theme: 'system',
		submitKey: 'enter',
		fontSize: DEFAULT_FONT_SIZE,
	},
})

/**
 * Keep the tool arrays and only the MCP entries that parse. One corrupt server would
 * otherwise fail the whole document and reset the user's providers and API keys.
 */
function sanitizeTools(value: unknown, fallback: ToolSettings): ToolSettings {
	if (!value || typeof value !== 'object') return fallback

	const record = value as { enabled?: unknown; autoApprove?: unknown; mcp?: unknown }
	const ids = (input: unknown) =>
		Array.isArray(input) ? input.filter((id): id is string => typeof id === 'string') : undefined

	const servers: ToolSettings['mcp'] = []
	const seen = new Set<string>()
	if (Array.isArray(record.mcp)) {
		for (const entry of record.mcp) {
			const parsed = mcpServerSchema.safeParse(entry)
			if (!parsed.success || seen.has(parsed.data.id)) continue
			seen.add(parsed.data.id)
			servers.push(parsed.data)
		}
	}

	return {
		enabled: ids(record.enabled) ?? fallback.enabled,
		autoApprove: ids(record.autoApprove) ?? fallback.autoApprove,
		mcp: servers,
	}
}

/**
 * A bad math flag must not reset the rest of the document (that would drop providers and API
 * keys), so it is repaired here rather than failing the whole parse.
 */
function sanitizeRenderingSettings(value: unknown, fallback: RenderingSettings): RenderingSettings {
	if (!value || typeof value !== 'object') return fallback
	const record = value as Record<string, unknown>
	return {
		math: typeof record.math === 'boolean' ? record.math : fallback.math,
	}
}

/**
 * One bad UI field must not reset the others, and must never reset the rest of the document
 * (that would drop providers and API keys).
 */
function sanitizeUiSettings(value: unknown, fallback: UiSettings): UiSettings {
	if (!value || typeof value !== 'object') return fallback
	const record = value as Record<string, unknown>
	const parsed = uiSettingsSchema.safeParse(record)
	if (parsed.success) return parsed.data

	const theme = record.theme
	const submitKey = record.submitKey
	return {
		theme: theme === 'system' || theme === 'light' || theme === 'dark' ? theme : fallback.theme,
		submitKey: submitKey === 'enter' || submitKey === 'mod+enter' ? submitKey : fallback.submitKey,
		fontSize: fontSizeSchema.safeParse(record.fontSize).data ?? fallback.fontSize,
	}
}

/**
 * Turn whatever was stored into a valid settings object.
 *
 * Built-in prompt templates are always present (user copies are kept alongside them), and
 * the default model is dropped rather than kept when its provider is gone.
 */
export function normalizeSettings(input: unknown): AppSettings {
	const defaults = defaultSettings()

	// A document this build wrote is validated field by field, so one malformed subtree (a corrupt
	// MCP server, a bad rendering flag) is repaired on its own instead of resetting providers and
	// keys with it. Anything else — a document from another version — is replaced wholesale.
	const stored = input && typeof input === 'object' ? (input as Record<string, unknown>) : null
	const candidate = stored
		? {
				...stored,
				context: { ...defaults.context, ...((stored.context as Record<string, unknown> | undefined) ?? {}) },
				tools: sanitizeTools(stored.tools, defaults.tools),
				rendering: sanitizeRenderingSettings(stored.rendering, defaults.rendering),
				ui: sanitizeUiSettings(stored.ui, defaults.ui),
			}
		: stored

	const parsed = settingsSchema.safeParse(candidate)
	if (!parsed.success) return defaults

	const settings = parsed.data as AppSettings

	const templateIds = new Set(settings.promptTemplates.map((template) => template.id))
	for (const template of builtInPromptTemplates) {
		if (!templateIds.has(template.id)) settings.promptTemplates.push(template)
	}

	// A reference nobody offers fails every run, so a stale default is repaired here rather
	// than left for the first prompt to trip over.
	settings.defaultModel = resolveDefaultModel(settings.providers, settings.defaultModel)

	// Drop tool ids that no longer exist.
	const knownTools = new Set(BUILT_IN_TOOL_IDS)
	settings.tools.enabled = settings.tools.enabled.filter((id) => knownTools.has(id))
	settings.tools.autoApprove = settings.tools.autoApprove.filter((id) => knownTools.has(id))

	return settings
}

/**
 * Whether a stored template no longer matches the copy this build ships.
 *
 * The extension's templates change between versions, so a user who never edited one still ends
 * up holding the older text: it was copied into settings when it was first inserted. Comparing
 * here is what lets Settings offer a Reset that means "take the one in this package", and what
 * keeps the drift notice honest — it appears only when the texts really differ, not merely
 * because the entry is built in.
 *
 * A user template has no shipped counterpart and is never drifted.
 */
export function templateDrifted(template: PromptTemplate): boolean {
	const shipped = builtInPromptTemplates.find((entry) => entry.id === template.id)
	if (!shipped) return false
	return (
		template.prompt !== shipped.prompt ||
		template.name !== shipped.name ||
		(template.description ?? '') !== (shipped.description ?? '')
	)
}

/** The shipped copy of a template, for a Reset that follows the package rather than the store. */
export function shippedTemplate(id: string): PromptTemplate | undefined {
	const shipped = builtInPromptTemplates.find((entry) => entry.id === id)
	return shipped ? { ...shipped } : undefined
}

/**
 * The built-in tool ids the user has enabled.
 *
 * One accessor rather than a direct read of `settings.tools.enabled`, so the two questions built
 * on it — "may the model act on a page?" and "is any tool offered at all?" — cannot drift from
 * each other, and an agent narrows this set rather than starting from a second list.
 */
export function enabledBuiltInTools(settings: AppSettings): string[] {
	return settings.tools.enabled
}

/** True when at least one tool could be offered to the model. */
export function hasEnabledTools(settings: AppSettings): boolean {
	return enabledBuiltInTools(settings).length > 0 || settings.tools.mcp.some((server) => server.enabled)
}

export function getProvider(settings: AppSettings, providerId: string): ProviderSettings | undefined {
	return settings.providers.find((provider) => provider.id === providerId)
}

/**
 * A reference is usable only while its provider exists and still offers that id.
 *
 * Exported because a conversation remembers the model that answered it, and reopening the chat
 * must check that model against today's settings before adopting it: a provider can be removed,
 * or a server can stop serving an id, between two openings.
 */
export function isOfferedModel(providers: ProviderSettings[], ref: ModelRef | null): ref is ModelRef {
	return (
		ref !== null &&
		providers.some((provider) => provider.id === ref.providerId && provider.models.includes(ref.modelId))
	)
}

/**
 * The model new chats start with.
 *
 * `requested` is an explicit choice (the provider table's star, or the first model of a
 * provider just added) and wins whenever it is still offered. Otherwise the current default
 * survives, so an unrelated edit never moves it. The last resort is the first model of the
 * first provider that offers any — a chat needs some model, and a reference nobody offers
 * would fail every run.
 */
export function resolveDefaultModel(
	providers: ProviderSettings[],
	current: ModelRef | null,
	requested?: ModelRef | null,
): ModelRef | null {
	if (requested && isOfferedModel(providers, requested)) return requested
	if (isOfferedModel(providers, current)) return current
	const first = providers.find((provider) => provider.models.length > 0)
	const modelId = first?.models[0]
	return first && modelId ? { providerId: first.id, modelId } : null
}

/**
 * The effort used when a model carries no choice of its own. There is deliberately no
 * global setting any more: effort is either this fallback or the model's own entry, and the
 * composer chip writes that entry.
 */
export const DEFAULT_THINKING: ThinkingSelection = { level: 'auto' }

/** The reasoning effort for one model: its own choice, else the shared fallback. */
export function thinkingForModel(provider: ProviderSettings, modelId: string): ThinkingSelection {
	return provider.modelThinking?.[modelId] ?? DEFAULT_THINKING
}

/**
 * The name a model is shown by: the label its server reported, else its id.
 *
 * One rule for every surface — the provider table, the picker's rows and the transcript's
 * footer — because a model named by its friendly label in Settings and by its raw id in the
 * panel reads as two different models to the person comparing the two lists. A server that
 * reports a label usually derives it by dropping the publisher prefix, so the id is still the
 * fact; `modelTitle` keeps both for a tooltip and for the row where both fit.
 */
export function modelLabel(provider: ProviderSettings | undefined, modelId: string): string {
	const label = provider?.modelDetails?.find((model) => model.id === modelId)?.label
	return label && label !== modelId ? label : modelId
}

/**
 * The label and the id together, `Label (id)` — the row text the provider table draws, and the
 * tooltip the picker and the meta row carry. A label is not unique on its own: a server that
 * lists two quants of one repo labels both with the repo name, so the id is what names one.
 */
export function modelTitle(provider: ProviderSettings | undefined, modelId: string): string {
	const label = modelLabel(provider, modelId)
	return label === modelId ? modelId : `${label} (${modelId})`
}

/** The model that produced an answer, as the transcript names it. */
export function describeModel(settings: AppSettings, ref: { providerId: string; modelId: string }): string {
	const provider = getProvider(settings, ref.providerId)
	if (!provider) return ref.modelId
	return modelLabel(provider, ref.modelId) || provider.label
}
