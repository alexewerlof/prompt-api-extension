import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { selectionState, setIdInList, type SelectionState } from '../../core/selection'
import { skillsByOrigin, type SkillMeta } from '../../core/skills'
import { Checkbox } from './Checkbox'
import { Notice } from './Notice'
import { SettingsButton } from './SettingsButton'

/**
 * The Skills menu body: one tree of pickable skills, shaped like the Tools tree.
 *
 * The two groups are the two origins, because that is what the user needs to know before
 * switching one on: a built-in ships with the extension, and a skill of their own is a file they
 * imported. Both are the same kind of row, so a group's checkbox is the tri-state one and a
 * skill's is a plain checkbox.
 *
 * The count pill on the bar is the point of the whole menu: the catalogue is sent with every
 * request, so the number of enabled skills is a figure the user should see before typing rather
 * than discover in the context meter.
 */
export function SkillTree({
	skills,
	enabled,
	onChange,
	onClose,
	disabledReason,
}: {
	skills: readonly SkillMeta[]
	enabled: readonly string[]
	onChange: (ids: string[]) => void
	onClose: () => void
	/** Why skills cannot be used at all — the shell is off, or no model is chosen. */
	disabledReason?: string
}) {
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
	const { builtIn, custom } = skillsByOrigin(skills)

	const toggleExpanded = (id: string) =>
		setExpanded((current) => {
			const next = new Set(current)
			if (next.has(id)) next.delete(id)
			else next.add(id)
			return next
		})

	if (disabledReason) {
		return (
			<>
				<div className="popover__header">
					<span className="popover__group-label">Skills</span>
					<SettingsButton section="skills" label="Manage skills" onClose={onClose} />
				</div>
				{/* A skill is a file nothing could open, so the catalogue is skipped — the feature is
				    off, the chat is not. */}
				<div className="popover__list">
					<Notice shape="box" tone="warn">
						{disabledReason}
					</Notice>
				</div>
			</>
		)
	}

	return (
		<>
			<div className="popover__header">
				<span className="popover__group-label">Skills</span>
				<SettingsButton section="skills" label="Manage skills" onClose={onClose} />
			</div>
			<div className="popover__list">
				<ul className="set-tree">
					<SkillGroup
						id="built-in-skills"
						label="Built-in"
						skills={builtIn}
						enabled={enabled}
						expanded={expanded.has('built-in-skills')}
						onToggleExpanded={toggleExpanded}
						onChange={onChange}
					/>
					<SkillGroup
						id="custom-skills"
						label="Yours"
						skills={custom}
						enabled={enabled}
						expanded={expanded.has('custom-skills')}
						onToggleExpanded={toggleExpanded}
						onChange={onChange}
						empty="No skills of your own yet."
					/>
				</ul>
				<p className="set-tree__hint">
					Each skill adds one line to every request. The model reads a skill&apos;s body with the shell when
					it needs it.
				</p>
			</div>
		</>
	)
}

/** One origin: a tri-state checkbox for the whole group and a disclosure button for its rows. */
function SkillGroup({
	id,
	label,
	skills,
	enabled,
	expanded,
	onToggleExpanded,
	onChange,
	empty,
}: {
	id: string
	label: string
	skills: readonly SkillMeta[]
	enabled: readonly string[]
	expanded: boolean
	onToggleExpanded: (id: string) => void
	onChange: (ids: string[]) => void
	empty?: string
}) {
	const state: SelectionState = selectionState(
		skills.filter((skill) => enabled.includes(skill.id)).length,
		skills.length,
	)

	const setGroup = (checked: boolean) => {
		let next = [...enabled]
		for (const skill of skills) next = setIdInList(next, skill.id, checked)
		onChange(next)
	}

	return (
		<li className="set-tree__group">
			<div className="set-tree__head">
				<Checkbox
					label={`Enable every ${label.toLowerCase()} skill`}
					checked={state === 'all'}
					indeterminate={state === 'some'}
					disabled={skills.length === 0}
					onChange={setGroup}
				/>
				<button
					type="button"
					className="set-tree__toggle"
					aria-expanded={expanded}
					aria-controls={expanded ? `${id}-items` : undefined}
					title={expanded ? 'Collapse' : 'Expand'}
					onClick={() => onToggleExpanded(id)}
				>
					{expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
					<span className="set-tree__label">{label}</span>
				</button>
				<span className="set-tree__meta">{skills.length > 0 ? skills.length : ''}</span>
			</div>
			{expanded && (
				<ul className="set-tree__items" id={`${id}-items`}>
					{skills.length > 0 ? (
						skills.map((skill) => (
							<li key={skill.id}>
								<label className="set-tree__row">
									<Checkbox
										label={`Enable ${skill.name}`}
										checked={enabled.includes(skill.id)}
										onChange={(checked) => onChange(setIdInList(enabled, skill.id, checked))}
									/>
									<span className="set-tree__text">
										<span className="popover__item-main">{skill.id}</span>
										<span className="popover__item-sub">{skill.description}</span>
									</span>
								</label>
							</li>
						))
					) : (
						<li className="set-tree__hint">{empty ?? 'Nothing here.'}</li>
					)}
				</ul>
			)}
		</li>
	)
}
