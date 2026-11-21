import { useState } from 'react'
import type { AppSettings, PromptTemplate, ToolSettings } from '../../core/types'
import type { AgentDefinition } from '../../core/agents'
import type { SkillMeta } from '../../core/skills'
import { mcpServerKey } from '../../core/mcp'
import { effectiveBuiltInTools } from '../../core/agents'
import { isMcpToolEnabled } from '../../core/tool-selection'
import { mcpCatalogStore, type McpCatalogEntry } from '../../state/mcp'
import { useBarMenu } from '../menu-bar'
import { useStore } from '../useStore'
import { MenuButton } from './MenuButton'
import { Notice } from './Notice'
import { Popover } from './Popover'
import { SettingsButton } from './SettingsButton'
import { SkillTree } from './SkillTree'
import { ToolTree } from './ToolTree'

export function PromptTemplateMenu({
	templates,
	onSelect,
}: {
	templates: PromptTemplate[]
	onSelect: (template: PromptTemplate) => void
}) {
	const menu = useBarMenu('templates-menu__trigger')
	const [query, setQuery] = useState('')

	if (templates.length === 0) return null

	const needle = query.trim().toLowerCase()
	const matches = needle
		? templates.filter(
				(template) =>
					template.name.toLowerCase().includes(needle) ||
					(template.description ?? '').toLowerCase().includes(needle),
			)
		: templates

	return (
		<Popover
			open={menu.open}
			onClose={menu.close}
			width={300}
			align="start"
			flush
			trigger={
				<MenuButton
					block="templates-menu__trigger"
					label="Templates"
					title="Prompt templates"
					expanded={menu.open}
					onClick={menu.toggle}
					onHover={menu.hover}
				/>
			}
		>
			<div className="popover__header">
				<input
					className="input input--compact"
					placeholder="Search templates"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					autoFocus
				/>
				<SettingsButton section="templates" label="Manage templates" onClose={menu.close} />
			</div>
			<div className="popover__list">
				<div className="popover__group">
					<div className="popover__group-label">Insert a prompt</div>
					{matches.length === 0 && <p className="popover__empty">No templates match.</p>}
					{matches.map((template) => (
						<button
							key={template.id}
							type="button"
							className="popover__item popover__item--stacked"
							onClick={() => {
								onSelect(template)
								menu.close()
							}}
						>
							<span className="popover__item-main">{template.name}</span>
							{template.description && <span className="popover__item-sub">{template.description}</span>}
						</button>
					))}
				</div>
			</div>
		</Popover>
	)
}

export function ToolsMenu({
	settings,
	onChange,
	disabledReason,
	agent,
}: {
	settings: AppSettings
	onChange: (tools: ToolSettings) => void
	disabledReason?: string
	/** The agent in use, whose own list narrows what the pill counts. */
	agent: AgentDefinition | null
}) {
	const menu = useBarMenu('tools-menu__trigger')
	const catalog = useStore(mcpCatalogStore)
	const enabledCount = countEnabledTools(settings, catalog, agent)

	return (
		<Popover
			open={menu.open}
			onClose={menu.close}
			width={320}
			align="start"
			flush
			trigger={
				<MenuButton
					block="tools-menu__trigger"
					label="Tools"
					count={enabledCount}
					title={disabledReason ?? 'Tools the model may use'}
					expanded={menu.open}
					muted={Boolean(disabledReason)}
					onClick={menu.toggle}
					onHover={menu.hover}
				/>
			}
		>
			{disabledReason ? (
				<div className="popover__list">
					<Notice shape="box" tone="warn">
						{disabledReason}
					</Notice>
				</div>
			) : (
				<ToolTree settings={settings} onChange={onChange} onClose={menu.close} />
			)}
		</Popover>
	)
}

/**
 * What the chip's number counts: every tool the model could call right now. An MCP server
 * whose tools have not been discovered yet contributes nothing — it is switched on, but
 * until the server answers there is no tool to count, and counting the server itself would
 * make a server with all of its tools turned off look the same as one with six.
 *
 * The built-in count is the **agent's** intersection, not the user's whole set: an agent that
 * drops `search_web` must not have the pill claim it.
 */
function countEnabledTools(
	settings: AppSettings,
	catalog: Record<string, McpCatalogEntry>,
	agent: AgentDefinition | null,
): number {
	const builtIn = effectiveBuiltInTools(settings, agent).length
	const remote = settings.tools.mcp.reduce((total, server) => {
		if (!server.enabled) return total
		const entry = catalog[mcpServerKey(server)]
		if (!entry) return total
		return total + entry.tools.filter((tool) => isMcpToolEnabled(server, tool.name)).length
	}, 0)
	return builtIn + remote
}

/**
 * The Skills menu: the count of enabled skills, and the tree that changes it.
 *
 * The count is the point. The catalogue is part of every request, so the number of skills on is
 * a figure the user should see before typing — which is also why the menu sits next to Tools:
 * both answer "what am I sending with this prompt".
 */
export function SkillsMenu({
	skills,
	enabled,
	onChange,
	disabledReason,
}: {
	skills: readonly SkillMeta[]
	enabled: readonly string[]
	onChange: (ids: string[]) => void
	disabledReason?: string
}) {
	const menu = useBarMenu('skills-menu__trigger')

	return (
		<Popover
			open={menu.open}
			onClose={menu.close}
			width={320}
			align="start"
			flush
			trigger={
				<MenuButton
					block="skills-menu__trigger"
					label="Skills"
					// Zero when the block is not sent at all: the pill counts what the request carries,
					// so a chat whose shell is off is not shown carrying three skills.
					count={disabledReason ? 0 : enabled.length}
					title={disabledReason ?? 'Skills the model may read'}
					expanded={menu.open}
					muted={Boolean(disabledReason)}
					onClick={menu.toggle}
					onHover={menu.hover}
				/>
			}
		>
			<SkillTree
				skills={skills}
				enabled={enabled}
				onChange={onChange}
				onClose={menu.close}
				disabledReason={disabledReason}
			/>
		</Popover>
	)
}
