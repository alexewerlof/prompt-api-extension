import { useState } from 'react'
import { ChevronDown, Plus, RefreshCw, Settings, Trash2 } from 'lucide-react'
import { Checkbox } from '../../app/components/Checkbox'
import {
	SelectField,
	Switch,
	SwitchField,
	SwitchRangeField,
	TextAreaField,
	TextField,
	RangeField,
} from '../../settings/fields'
import { Col, Grid, Group, Row, Section } from '../showcase'

/** A state sample has to say which state it is: the control alone is just a shape. */
function State({ children, label }: { children: React.ReactNode; label: string }) {
	return (
		<span className="ui__control">
			{children}
			<span className="hint">{label}</span>
		</span>
	)
}

/**
 * The controls. Every sample here is the real component or the real kit class, so a change to
 * a button's height or a switch's track shows up in the same place the app gets it from.
 */
export function Controls() {
	const [checked, setChecked] = useState(true)
	const [on, setOn] = useState(true)
	const [text, setText] = useState('http://localhost:8080/v1')
	const [choice, setChoice] = useState('enter')
	const [area, setArea] = useState('You are a helpful assistant. Answer from the pages added to the chat.')
	const [share, setShare] = useState(15)

	return (
		<Section
			id="controls"
			title="Controls"
			note={
				<>
					The atoms of <code className="inline-code">styles/kit/controls.css</code> and{' '}
					<code className="inline-code">fields.css</code>. The panel draws them at 28px and a full-page
					surface at 36px, which is the one metric a surface re-scopes.
				</>
			}
		>
			<Group title="Buttons" classes=".button · --primary · --ghost · --danger · --icon · --sm">
				<Col>
					<Row>
						<button type="button" className="button">
							Default
						</button>
						<button type="button" className="button button--primary">
							<Plus size={14} />
							Primary
						</button>
						<button type="button" className="button button--ghost">
							Ghost
						</button>
						<button type="button" className="button button--danger">
							<Trash2 size={14} />
							Danger
						</button>
						<button type="button" className="button button--icon" aria-label="Settings">
							<Settings size={14} />
						</button>
						<button type="button" className="button" disabled>
							Disabled
						</button>
					</Row>
					<Row>
						<button type="button" className="button button--sm">
							<RefreshCw size={13} />
							Small
						</button>
						<button type="button" className="button button--sm button--icon" aria-label="Add">
							<Plus size={13} />
						</button>
						<button
							type="button"
							className="button button--ghost button--icon button--sm"
							aria-label="Remove"
						>
							<Trash2 size={13} />
						</button>
						<button type="button" className="button hover-action" style={{ opacity: 1 }}>
							Hover action
						</button>
					</Row>
				</Col>
			</Group>

			{/* The one metric that differs per surface, shown rather than described. */}
			<Group title="Settings density" classes=".page--settings → --button-height: 36px">
				<Row>
					<button type="button" className="button">
						Default
					</button>
					<button type="button" className="button button--primary">
						Primary
					</button>
					<span className="select-wrap">
						<select className="select" aria-label="Density sample" defaultValue="enter">
							<option value="enter">Enter sends</option>
							<option value="mod">Ctrl+Enter sends</option>
						</select>
						<ChevronDown className="select__chevron" size={16} />
					</span>
				</Row>
			</Group>

			<Group title="Badges" classes=".badge · --accent · --danger">
				<Row>
					<span className="badge">read-only</span>
					<span className="badge badge--accent">3 tools</span>
					<span className="badge badge--danger">unreachable</span>
					<span className="badge">stopped</span>
				</Row>
			</Group>

			{/* A button that reads as a link inside a sentence: the "this path" in a hint that
			    offers to open where the thing lives. */}
			<Group title="Link button" classes=".link-button">
				<Row>
					<span className="faint">
						One file per agent in{' '}
						<button type="button" className="link-button">
							/home/user/.agents
						</button>
						, and it appears here.
					</span>
				</Row>
			</Group>

			<Group title="Segmented control" classes=".segmented · .segmented__item[aria-pressed]">
				<Row>
					<span className="segmented" role="group" aria-label="View">
						<button type="button" className="segmented__item" aria-pressed={true}>
							Rendered
						</button>
						<button type="button" className="segmented__item" aria-pressed={false}>
							Raw
						</button>
					</span>
					<span className="segmented" role="group" aria-label="View, second item current">
						<button type="button" className="segmented__item" aria-pressed={false}>
							Rendered
						</button>
						<button type="button" className="segmented__item" aria-pressed={true}>
							Raw
						</button>
					</span>
				</Row>
			</Group>

			<Group title="Checkbox" classes=".checkbox (native · indeterminate)">
				<Row>
					<State label="unchecked">
						<Checkbox label="Unchecked" checked={false} onChange={() => undefined} />
					</State>
					<State label="checked">
						<Checkbox label="Checked" checked={checked} onChange={setChecked} />
					</State>
					<State label="indeterminate">
						<Checkbox
							label="Indeterminate"
							indeterminate={true}
							checked={false}
							onChange={() => undefined}
						/>
					</State>
					<State label="disabled">
						<Checkbox label="Disabled" checked={false} disabled onChange={() => undefined} />
					</State>
					<State label="disabled, checked">
						<Checkbox label="Disabled and checked" checked={true} disabled onChange={() => undefined} />
					</State>
				</Row>
			</Group>

			<Group title="Switch" classes=".switch · .switch__knob · [aria-checked='true']">
				<Row>
					<State label="off">
						<Switch label="Off" checked={false} onChange={() => undefined} />
					</State>
					<State label="on">
						<Switch label="On" checked={on} onChange={setOn} />
					</State>
					<State label="disabled">
						<Switch label="Disabled" checked={false} disabled onChange={() => undefined} />
					</State>
					<State label="disabled, on">
						<Switch label="Disabled and on" checked={true} disabled onChange={() => undefined} />
					</State>
				</Row>
			</Group>

			<Group title="Text field" classes=".field · .field__label · .field__hint · .input">
				<TextField
					label="Base URL"
					value={text}
					onChange={setText}
					placeholder="http://localhost:8080/v1"
					hint="An OpenAI-compatible endpoint. Plain HTTP is allowed on localhost."
				/>
			</Group>

			<Group title="Select" classes=".select-wrap · .select · .select__chevron">
				<SelectField
					label="Submit key"
					value={choice}
					onChange={setChoice}
					hint="What sends the prompt."
					options={[
						{ value: 'enter', label: 'Enter sends' },
						{ value: 'mod', label: 'Ctrl+Enter sends' },
					]}
				/>
			</Group>

			<Group title="Textarea" classes=".textarea (.field--stacked)">
				<TextAreaField
					label="Instructions"
					value={area}
					onChange={setArea}
					hint="A multi-line field: the text wraps and the box scrolls past its own height."
				/>
			</Group>

			<Group title="Range" classes=".range · .range__value">
				<RangeField
					label="Memory share of the window"
					value={share}
					min={5}
					max={30}
					step={1}
					format={(value) => `${value}%`}
					onChange={setShare}
				/>
			</Group>

			<Group title="Switch row" classes=".field + .switch">
				<SwitchField
					label="Render math with KaTeX"
					hint="Loads a chunk on demand the first time an answer contains an equation."
					checked={on}
					onChange={setOn}
				/>
			</Group>

			<Group title="Switch + value row" classes=".field--split (label, switch, hint and range on a two-row grid)">
				<SwitchRangeField
					label="Step limit"
					hint="Model calls before the answer stops."
					checked={on}
					min={1}
					max={20}
					step={1}
					value={share}
					format={(value) => String(value)}
					onChange={setShare}
					onCheck={setOn}
				/>
			</Group>

			<Group title="Two-column grid" classes=".grid-2 > .field">
				<Grid>
					<TextField label="Compaction threshold" value="75%" onChange={() => undefined} />
					<TextField label="Keep recent turns" value="4" onChange={() => undefined} />
				</Grid>
			</Group>

			<Group title="Hover action" classes=".hover-action (revealed by its row)">
				<Row>
					<span className="badge">opacity 0 until the row is hovered</span>
					<button
						type="button"
						className="button button--ghost button--icon button--sm hover-action"
						aria-label="Delete"
					>
						<Trash2 size={13} />
					</button>
				</Row>
			</Group>

			<Group title="Inline code" classes=".inline-code">
				<Row>
					<code className="inline-code">src/styles/kit</code>
					<code className="inline-code">~/.local/share/pages</code>
					<code className="inline-code">read_page</code>
				</Row>
			</Group>
		</Section>
	)
}
