import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export function Field({
	label,
	hint,
	children,
	stacked,
}: {
	label: string
	hint?: ReactNode
	children: ReactNode
	stacked?: boolean
}) {
	return (
		<label className={`field${stacked ? ' field--stacked' : ''}`}>
			<span className="field__text">
				<span className="field__label">{label}</span>
				{hint && <span className="field__hint">{hint}</span>}
			</span>
			{children}
		</label>
	)
}

export function TextField({
	label,
	value,
	onChange,
	placeholder,
	hint,
	type = 'text',
}: {
	label: string
	value: string
	onChange: (value: string) => void
	placeholder?: string
	hint?: ReactNode
	type?: 'text' | 'password' | 'url'
}) {
	return (
		<Field label={label} hint={hint}>
			<input
				className="input"
				type={type}
				value={value}
				placeholder={placeholder}
				onChange={(event) => onChange(event.target.value)}
				spellCheck={false}
				autoComplete="off"
			/>
		</Field>
	)
}

export function TextAreaField({
	label,
	value,
	onChange,
	rows = 6,
	hint,
	placeholder,
}: {
	label: string
	value: string
	onChange: (value: string) => void
	rows?: number
	hint?: ReactNode
	placeholder?: string
}) {
	return (
		<Field label={label} hint={hint} stacked>
			<textarea
				className="textarea"
				rows={rows}
				value={value}
				placeholder={placeholder}
				onChange={(event) => onChange(event.target.value)}
				spellCheck={false}
			/>
		</Field>
	)
}

export function SelectField<T extends string>({
	label,
	value,
	options,
	onChange,
	hint,
}: {
	label: string
	value: T
	options: Array<{ value: T; label: string }>
	onChange: (value: T) => void
	hint?: ReactNode
}) {
	return (
		<Field label={label} hint={hint}>
			<span className="select-wrap">
				<select className="select" value={value} onChange={(event) => onChange(event.target.value as T)}>
					{options.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</select>
				<ChevronDown className="select__chevron" size={16} />
			</span>
		</Field>
	)
}

export function RangeField({
	label,
	value,
	min,
	max,
	step,
	format,
	onChange,
	hint,
	disabled,
}: {
	label: string
	value: number
	min: number
	max: number
	step: number
	format?: (value: number) => string
	onChange: (value: number) => void
	hint?: ReactNode
	/** Greys the slider while the switch that owns it is off; the value is kept as it was. */
	disabled?: boolean
}) {
	return (
		<Field label={label} hint={hint}>
			<div className="range">
				<input
					type="range"
					min={min}
					max={max}
					step={step}
					value={value}
					disabled={disabled}
					onChange={(event) => onChange(Number(event.target.value))}
				/>
				<span className="range__value">{format ? format(value) : String(value)}</span>
			</div>
		</Field>
	)
}

export function Switch({
	label,
	checked,
	disabled,
	title,
	onChange,
}: {
	label: string
	checked: boolean
	disabled?: boolean
	/** Tooltip and visible-short-caption pairing: the caption says less than this. */
	title?: string
	onChange: (checked: boolean) => void
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			title={title}
			className="switch"
			disabled={disabled}
			onClick={() => onChange(!checked)}
		>
			<span className="switch__knob" />
		</button>
	)
}

/**
 * A labelled row whose value is switched on: the switch takes the name's line and the slider
 * takes the hint's, both on the trailing edge.
 *
 * Two rows for one setting is a row too many, but a switch and a slider on one line is a
 * squeeze: the switch reads as the row's "on" beside the name it belongs to, while the amount
 * gets a line of its own with the sentence that explains it. The two controls share the second
 * column, so the slider ends under the switch that owns it. Not a `Field`, because `Field`
 * renders a `<label>` and a button inside a label double-toggles; each control carries its own
 * `aria-label` instead.
 */
export function SwitchRangeField({
	label,
	hint,
	checked,
	min,
	max,
	step,
	value,
	format,
	onChange,
	onCheck,
}: {
	label: string
	hint?: ReactNode
	checked: boolean
	min: number
	max: number
	step: number
	value: number
	format?: (value: number) => string
	onChange: (value: number) => void
	onCheck: (checked: boolean) => void
}) {
	return (
		<div className="field field--split">
			<span className="field__label">{label}</span>
			<Switch label={label} checked={checked} onChange={onCheck} />
			{hint && <span className="field__hint">{hint}</span>}
			<div className="range">
				<input
					type="range"
					aria-label={`${label} value`}
					min={min}
					max={max}
					step={step}
					value={value}
					disabled={!checked}
					onChange={(event) => onChange(Number(event.target.value))}
				/>
				<span className="range__value">{format ? format(value) : String(value)}</span>
			</div>
		</div>
	)
}

/**
 * A labelled boolean row: text on the left, switch on the right. Not a `Field`,
 * because `Field` renders a `<label>` and a button inside a label double-toggles.
 */
export function SwitchField({
	label,
	hint,
	checked,
	disabled,
	onChange,
}: {
	label: string
	hint?: ReactNode
	checked: boolean
	disabled?: boolean
	onChange: (checked: boolean) => void
}) {
	return (
		<div className="field">
			<span className="field__text">
				<span className="field__label">{label}</span>
				{hint && <span className="field__hint">{hint}</span>}
			</span>
			<Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
		</div>
	)
}
