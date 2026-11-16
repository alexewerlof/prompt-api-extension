import type { AppSettings, McpServerSettings, ProviderSettings } from '../../core/types'

/**
 * The settings document as the model may see it.
 *
 * Four files rather than one, because the question "what is this extension configured to do" is
 * asked about one area at a time, and a single 400-line document would cost a whole read for a
 * one-line answer.
 *
 * **Nothing here can leak a credential.** An API key is rendered as its state, and a request
 * header is rendered as its name only: a header value is where a bearer token lives, and the
 * model has no use for it. Redaction happens here, at the only place that builds these strings,
 * so a new secret field has exactly one place to be handled.
 */

const HIDDEN = '(set, hidden)'
const UNSET = '(not set)'

function headerNames(headers: Record<string, string>): string {
	const names = Object.keys(headers)
	return names.length === 0 ? 'none' : names.join(', ')
}

function providerBlock(provider: ProviderSettings): string {
	const lines = [
		`### ${provider.label} (${provider.id})`,
		`base URL: ${provider.baseURL ?? '(built in)'}`,
		`API key: ${provider.apiKey ? HIDDEN : UNSET}`,
		`extra headers: ${headerNames(provider.headers ?? {})}`,
		`models: ${provider.models.length > 0 ? provider.models.join(', ') : '(none)'}`,
	]
	if (provider.contextWindowOverride) lines.push(`context window override: ${provider.contextWindowOverride}`)
	if (provider.maxOutputTokensOverride) lines.push(`max output tokens override: ${provider.maxOutputTokensOverride}`)
	return lines.join('\n')
}

function mcpBlock(server: McpServerSettings): string {
	return [
		`### ${server.label} (${server.id})`,
		`url: ${server.url}`,
		`enabled: ${server.enabled}`,
		`auto-approve: ${server.autoApprove}`,
		`extra headers: ${headerNames(server.headers)}`,
		`tools turned off: ${server.disabledTools.length > 0 ? server.disabledTools.join(', ') : 'none'}`,
	].join('\n')
}

export interface SettingsDisplay {
	general: string
	providers: string
	tools: string
	context: string
}

export function parseSettingsForDisplay(settings: AppSettings): SettingsDisplay {
	const general = [
		'# Settings',
		'',
		'## Instructions',
		settings.systemPrompt.trim() || '(none)',
		'',
		'## Appearance',
		`theme: ${settings.ui.theme}`,
		`submit key: ${settings.ui.submitKey}`,
		`font size: ${settings.ui.fontSize}`,
		'',
		'## Rendering',
		`math: ${settings.rendering.math}`,
		'',
		'## Memory',
		`enabled: ${settings.memory.enabled}`,
		`share of the window: ${settings.memory.injectShare}`,
		`auto memories per message: ${settings.memory.autoLimit}`,
		'',
		`Default model: ${settings.defaultModel ? `${settings.defaultModel.providerId}/${settings.defaultModel.modelId}` : '(none)'}`,
		'',
	].join('\n')

	const providers = [
		'# Providers',
		'',
		settings.providers.length === 0
			? 'No provider is configured.'
			: settings.providers.map(providerBlock).join('\n\n'),
		'',
	].join('\n')

	const tools = [
		'# Tools',
		'',
		`enabled: ${settings.tools.enabled.join(', ') || '(none)'}`,
		`auto-approved: ${settings.tools.autoApprove.join(', ') || '(none)'}`,
		'',
		'## MCP servers',
		settings.tools.mcp.length === 0 ? 'None configured.' : settings.tools.mcp.map(mcpBlock).join('\n\n'),
		'',
	].join('\n')

	const context = [
		'# Context',
		'',
		`compaction threshold: ${settings.context.compactionThreshold}`,
		`keep recent turns: ${settings.context.keepRecentTurns}`,
		`output reserve ratio: ${settings.context.outputReserveRatio}`,
		`maximum tool steps per answer: ${settings.context.maxToolSteps}`,
		'',
	].join('\n')

	return { general, providers, tools, context }
}
