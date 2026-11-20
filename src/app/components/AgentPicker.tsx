import { useMemo, useState } from 'react'
import { DEFAULT_AGENT_ID, type AgentDefinition } from '../../core/agents'
import { useBarMenu } from '../menu-bar'
import { MenuButton } from './MenuButton'
import { Popover } from './Popover'
import { SettingsButton } from './SettingsButton'

/**
 * The meta row's trigger, which is the picker's only one: it is also its id in `openMenuStore`.
 *
 * There is no `Agent` item on the menu bar, for the same reason there is no `Model` one: the bar
 * names menus and the row names what they are set to. The agent sits beside the model because
 * the two answer the same question — who replies — and a name is what a user reads there.
 */
const AGENT_NAME_ID = 'composer__agent'

/**
 * The badge the agent a chat starts on carries.
 *
 * It is the only thing that says which row a new chat will use. `Ask` is otherwise an ordinary
 * agent — a file in the catalogue, a row with a description and the same `built-in` badge as the
 * two beside it — because it *is* one: it has instructions of its own, it just happens to be the
 * one a chat answers with until it is pointed at something narrower.
 */
const DEFAULT_BADGE = 'default'

/**
 * The agent in use, beside the model in the composer's meta row.
 *
 * Picking one only writes a pending choice. Nothing is committed until the prompt is sent: an
 * agent changes the system prompt, so committing on click would throw away the cached prefix for
 * a decision the user then reverted, and the whole point of the menu is that they can.
 *
 * A long name ellipsises through the kit's `.menu-item__value` and keeps the whole thing as its
 * tooltip, exactly as the model's name does, so the two controls in the row behave alike.
 */
export function AgentName({
	agents,
	current,
	onSelect,
	disabledReason,
}: {
	agents: readonly AgentDefinition[]
	/** The agent in use; a chat always resolves to one, the default agent until another is picked. */
	current: AgentDefinition | null
	onSelect: (id: string) => void
	/** Why the menu cannot do anything, when the composer cannot send at all. */
	disabledReason?: string
}) {
	const menu = useBarMenu(AGENT_NAME_ID)
	// `null` only when the catalogue is empty, which the shipped `Ask` makes impossible: a word is
	// still better there than an empty trigger.
	const label = current?.name ?? 'Agent'

	return (
		<Popover
			open={menu.open}
			onClose={menu.close}
			align="start"
			width={300}
			trigger={
				<MenuButton
					block={AGENT_NAME_ID}
					value={label}
					title={current ? `${current.name} — ${current.description}` : 'The agent this chat answers with'}
					expanded={menu.open}
					muted={Boolean(disabledReason)}
					onClick={menu.toggle}
				/>
			}
		>
			<AgentMenu agents={agents} current={current} onSelect={onSelect} onClose={menu.close} />
		</Popover>
	)
}

/**
 * The picker itself: a search box over the agents, then every agent.
 *
 * `Ask` is one of the rows — same badge, same description, first because the catalogue sorts by
 * id and it is the agent a chat answers with until another is chosen — rather than a category with
 * one member above the list. The search is there for the same reason the model picker has one —
 * two pickers in one row that look and behave differently are two things to learn — and it matches
 * the description as well as the name, because "the one that scrapes a page" is how a user
 * remembers an agent they have not used yet. `Popover` mounts this only while the menu is open, so
 * the query starts empty on every open.
 */
function AgentMenu({
	agents,
	current,
	onSelect,
	onClose,
}: {
	agents: readonly AgentDefinition[]
	current: AgentDefinition | null
	onSelect: (id: string) => void
	onClose: () => void
}) {
	const [query, setQuery] = useState('')

	const matches = useMemo(() => {
		const needle = query.trim().toLowerCase()
		return agents.filter(
			(agent) =>
				!needle ||
				agent.name.toLowerCase().includes(needle) ||
				agent.description.toLowerCase().includes(needle),
		)
	}, [agents, query])

	const empty = matches.length === 0

	return (
		<>
			<div className="popover__header">
				<input
					className="input input--compact"
					placeholder="Search agents"
					aria-label="Search agents"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					autoFocus
				/>
				<SettingsButton section="agents" label="Manage agents" onClose={onClose} />
			</div>
			<div className="popover__list">
				{empty && <p className="popover__empty">No agents match.</p>}
				{matches.length > 0 && (
					<div className="popover__group">
						<div className="popover__group-label">Agents</div>
						{matches.map((agent) => (
							<AgentRow
								key={agent.id}
								name={agent.name}
								description={agent.description}
								badges={[
									agent.builtIn ? 'built-in' : 'yours',
									...(agent.id === DEFAULT_AGENT_ID ? [DEFAULT_BADGE] : []),
								]}
								selected={current?.id === agent.id}
								onClick={() => {
									onSelect(agent.id)
									onClose()
								}}
							/>
						))}
					</div>
				)}
			</div>
		</>
	)
}

/** One row: the name, the badges that place it, its one-line description, and whether it is in use. */
function AgentRow({
	name,
	description,
	badges,
	selected,
	onClick,
}: {
	name: string
	description: string
	badges: string[]
	selected: boolean
	onClick: () => void
}) {
	return (
		<button
			type="button"
			className={`popover__item popover__item--stacked${selected ? ' popover__item--selected' : ''}`}
			aria-pressed={selected}
			onClick={onClick}
		>
			<span className="popover__item-row">
				<span className="popover__item-main">{name}</span>
				{badges.map((badge) => (
					<span key={badge} className="badge">
						{badge}
					</span>
				))}
			</span>
			{description && <span className="popover__item-sub">{description}</span>}
		</button>
	)
}
