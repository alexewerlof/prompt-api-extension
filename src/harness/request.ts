/**
 * What a request is made of.
 *
 * The context meter, the system prompt and the message list were assembled inside
 * `chat.ts`, which meant "what is the model about to be asked" could only be answered by
 * standing up the panel. It is now one function over a `RunPort`: it reads the facts,
 * builds the same `buildContext` the domain owns, and publishes the meter through the
 * port.
 *
 * Two rules survive the move unchanged, because they are the reason the code looks like
 * this at all:
 *
 * - **The tool list the meter counts is the tool list the request carries.** A schema is
 *   sent on every request, so a budget that leaves it out describes a smaller prompt
 *   than the one that goes out.
 * - **The prompt prefix only grows at the end.** Nothing generated — a date, the open
 *   tab — is added here; the system half is read once per run and the tab rides its own
 *   user message.
 */

import { buildContext, type ContextPart } from '../core/context/assembly'
import { usageRatio } from '../core/context/compaction'
import { createBudget, type TokenBudget } from '../core/context/tokens'
import { effectiveBuiltInTools, resolveAgent, type AgentDefinition } from '../core/agents'
import { getProvider, hasEnabledTools, isOfferedModel } from '../core/settings'
import { selectSkills, type SkillMeta } from '../core/skills'
import type { AppSettings, Conversation, ModelRef } from '../core/types'
import { modelContextWindow, getModelInfo } from '../providers/catalog'
import { AppError } from '../providers/errors'
import type { ModelSelection, RunPort } from './ports'

/** What one assembled request carries, beyond the meter the port publishes. */
export interface AssembledRequest {
	system: string
	messages: ReturnType<typeof buildContext>['messages']
	parts: ContextPart[]
	budget: TokenBudget
	totalTokens: number
	contextWindow: number
	/** The built-in tools this chat may offer, after the agent has narrowed them. */
	tools: string[]
	/** The skills whose catalogue is in the prompt, or none when the shell is off. */
	skills: SkillMeta[]
	agent: AgentDefinition | null
	toolsEnabled: boolean
}

/**
 * The model this turn will use, or a sentence naming the thing to fix.
 *
 * The chat remembers the model that answered it and the provider's list can change under
 * it — a model unticked in Settings, or an id edited in the dev sandbox's `.env`. An id
 * the provider no longer offers is refused here, with a sentence naming the composer,
 * because the alternative is the server's own `model not found` 400, which names nothing
 * the user can act on and leaves a request on the wire that could only fail.
 */
export function resolveSelection(settings: AppSettings, conversation: Conversation): ModelSelection {
	const wanted = conversation.model ?? settings.defaultModel
	if (!wanted) {
		// Two different problems, and the old sentence named only the first: a provider with no
		// model ticked is configured, so "add a provider" is advice the user has already taken and
		// cannot act on.
		throw new AppError(
			'unsupported',
			settings.providers.length === 0
				? 'Add a provider in Settings to get a model.'
				: 'No model is selected. Tick one under Settings → Model Providers, then pick it in the composer.',
		)
	}
	// Read the name before the offered-check narrows `wanted` away in its else branch.
	const wantedModelId = wanted.modelId
	if (!isOfferedModel(settings.providers, wanted)) {
		throw new AppError(
			'unsupported',
			`The model this chat uses (${wantedModelId}) is no longer offered. Pick another model in the composer.`,
		)
	}
	const provider = getProvider(settings, wanted.providerId)
	if (!provider)
		throw new AppError('unsupported', 'The selected provider was removed. Pick another model in the composer.')
	return { ref: wanted, provider, info: getModelInfo(wanted.modelId) }
}

/** The window for one selection: the user's override, else the server's figure, else the catalog. */
export function windowFor(selection: ModelSelection): number {
	return modelContextWindow(selection.provider, selection.ref.modelId)
}

/** The selection, or null when there is nothing to select — the meter has nothing to show. */
export function resolveSelectionQuietly(settings: AppSettings, conversation: Conversation): ModelSelection | null {
	try {
		return resolveSelection(settings, conversation)
	} catch {
		return null
	}
}

/** Two references name the same model. */
export function sameModel(a: ModelRef | null, b: ModelRef | null): boolean {
	if (!a || !b) return a === b
	return a.providerId === b.providerId && a.modelId === b.modelId
}

/**
 * The system half of the request, cached for the life of the document.
 *
 * A run reads it once, before its first request, because it is part of the prompt prefix
 * and a value that changed between two steps would throw the provider's cache away.
 * Until a run has read it the shipped text stands, which is what the meter shows when a
 * chat is opened before anything is sent.
 */
let systemPrompt: string | null = null

/** Read the system prompt once, at the start of a run. */
export async function loadSystemPrompt(port: RunPort): Promise<void> {
	systemPrompt = await port.readSystemPrompt()
}

/** The system prompt as it stands. */
export function currentSystemPrompt(port: RunPort): string {
	systemPrompt ??= port.builtInSystemPrompt()
	return systemPrompt
}

/**
 * Assemble the request and publish the meter.
 *
 * `toolsEnabledOverride` is for the one case the caller knows better than the settings:
 * every selected tool source failed to load, so the page index in the prompt cannot be
 * acted on and the meter must stop counting it.
 */
export function publishContext(
	port: RunPort,
	conversation: Conversation,
	settings: AppSettings,
	selection?: ModelSelection,
	toolsEnabledOverride?: boolean,
): AssembledRequest {
	const resolved = selection ?? resolveSelectionQuietly(settings, conversation)
	const contextWindow = resolved ? windowFor(resolved) : 8192
	// The agent decides which tools this chat may offer, so the meter, the request and the
	// page-add gate all read the same intersection rather than the user's whole set. Every chat
	// resolves to one — the default is the built-in `Ask` — so the prompt always names who answers.
	const agent = resolveAgent(port.agents(), conversation.agent)
	const tools = effectiveBuiltInTools(settings, agent)
	// A skill is a file, so a turn without the shell cannot use one: the block would name paths
	// nothing could open, which is a handle with no reader.
	const skills = port.hasPageTools(tools)
		? selectSkills(port.skills(), conversation.skills ?? port.defaultSkills())
		: []
	// Must match the submit path: a model with tools enabled but none of them available
	// cannot act on a page outline either.
	const toolsEnabled = toolsEnabledOverride ?? hasEnabledTools(settings)
	const budget = createBudget(
		contextWindow,
		settings.context.outputReserveRatio,
		settings.context.compactionThreshold,
	)
	const assembled = buildContext({
		conversation,
		// The shared prompt is the file in the bundle, and the user's own `~/system.md` is appended
		// after it, read once when the run started.
		systemPrompt: currentSystemPrompt(port),
		pages: port.pages(),
		toolsEnabled,
		// The same ids the request will offer, so the meter counts the schemas that actually travel.
		toolsTokens: toolsEnabled ? port.toolTokens(tools) : 0,
		mcpServers: [...port.mcpLabels()],
		agent,
		skills,
	})

	port.setContext({
		parts: assembled.parts,
		usedTokens: assembled.totalTokens,
		contextWindow,
		compactionAt: budget.compactionAt,
		ratio: usageRatio(assembled.totalTokens, contextWindow),
		budget,
	})

	return {
		system: assembled.system,
		messages: assembled.messages,
		parts: assembled.parts,
		budget,
		totalTokens: assembled.totalTokens,
		contextWindow,
		tools,
		skills,
		agent,
		toolsEnabled,
	}
}

/** Recompute the context meter (called on every conversation or settings change). */
export function refreshContext(port: RunPort): void {
	const settings = port.settings()
	const conversation = port.conversation()
	const selection = resolveSelectionQuietly(settings, conversation)
	if (!selection) return
	publishContext(port, conversation, settings, selection)
}
