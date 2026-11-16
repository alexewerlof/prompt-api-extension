import { useEffect, useState } from 'react'
import { FONT_SIZES, FONT_SIZE_SCALES } from '../../core/settings'
import type { FontSize } from '../../core/types'
import { Group, Row, Section } from '../showcase'

/**
 * The tokens: colour, type, space, radius and elevation. Every value is read from the live
 * document, so this section shows what the app is actually painting — not a copy of a
 * stylesheet — and a change to `tokens.css` is visible on reload.
 */

const COLORS = [
	'accent',
	'accent-strong',
	'accent-soft',
	'accent-border',
	'accent-contrast',
	'danger',
	'danger-soft',
	'danger-fg',
	'success',
	'warning',
	'memory',
	'bg',
	'bg-raised',
	'bg-sunken',
	'bg-hover',
	'bg-active',
	'fg',
	'fg-muted',
	'fg-faint',
	'border',
	'border-strong',
	'separator',
	'user-bubble',
	'code-bg',
	'nav-bg-selected',
	'nav-fg-selected',
]

const CODE_COLORS = [
	'code-keyword',
	'code-string',
	'code-number',
	'code-comment',
	'code-function',
	'code-attribute',
	'code-builtin',
	'code-variable',
]

const TYPE = [
	{ token: '--text-xs', label: 'Caption — a badge, a metadata line' },
	{ token: '--text-sm', label: 'Secondary — a row title in the panel' },
	{ token: '--text-md', label: 'Body — the base size' },
	{ token: '--text-title', label: 'Title — a section heading' },
	{ token: '--text-lg', label: 'Large — a settings brand' },
	{ token: '--text-xl', label: 'Extra large — an empty-state title' },
]

const SPACES = [1, 2, 3, 4, 5, 6, 7, 8]
const RADII = [
	{ token: '--radius-sm', label: 'sm' },
	{ token: '--radius-md', label: 'md' },
	{ token: '--radius-lg', label: 'lg' },
	{ token: '--radius-pill', label: 'pill' },
]

function value(token: string): string {
	return getComputedStyle(document.documentElement).getPropertyValue(token).trim()
}

/**
 * The used pixel size of each type token. `getPropertyValue` returns the declared `calc()`, which
 * says nothing about what is on screen; a probe element resolves it — and re-measuring on a text
 * size change is what proves the scale reached every surface.
 */
function useTypeSizes(size: FontSize): Record<string, string> {
	const [sizes, setSizes] = useState<Record<string, string>>({})

	useEffect(() => {
		// A frame later: the parent applies `--text-scale` in its own effect, and a probe read in
		// the same commit would show the previous scale.
		const frame = requestAnimationFrame(() => {
			const probe = document.createElement('span')
			probe.style.cssText = 'position: absolute; visibility: hidden; pointer-events: none'
			document.body.append(probe)
			const next: Record<string, string> = {}
			for (const entry of TYPE) {
				probe.style.fontSize = `var(${entry.token})`
				next[entry.token] = getComputedStyle(probe).fontSize
			}
			probe.remove()
			setSizes(next)
		})
		return () => cancelAnimationFrame(frame)
	}, [size])

	return sizes
}

export function Foundations({ size }: { size: FontSize }) {
	const sizes = useTypeSizes(size)

	return (
		<Section
			id="foundations"
			title="Foundations"
			note={
				<>
					The tokens from <code className="inline-code">src/styles/tokens.css</code>, read from the live
					document. The type rows are drawn at their real size, so switching the text size above moves them
					and nothing else.
				</>
			}
		>
			<Group title="Colour" classes="--accent · --bg · --fg · …">
				<div className="ui__swatches">
					{COLORS.map((token) => (
						<span key={token} className="ui__swatch" title={value(`--${token}`)}>
							<span
								className="ui__swatch-chip"
								style={{ '--swatch': `var(--${token})` } as React.CSSProperties}
							/>
							<span className="ui__swatch-name">--{token}</span>
						</span>
					))}
				</div>
			</Group>

			<Group title="Code palette" classes="--code-*">
				<div className="ui__swatches">
					{CODE_COLORS.map((token) => (
						<span key={token} className="ui__swatch" title={value(`--${token}`)}>
							<span
								className="ui__swatch-chip"
								style={{ '--swatch': `var(--${token})` } as React.CSSProperties}
							/>
							<span className="ui__swatch-name">--{token}</span>
						</span>
					))}
				</div>
			</Group>

			<Group title="Type scale" classes="--text-xs … --text-xl">
				<div className="ui__col">
					{TYPE.map((entry) => (
						<div key={entry.token} className="ui__type">
							<span className="ui__type-name">{entry.token}</span>
							<span style={{ fontSize: `var(${entry.token})` }}>{entry.label}</span>
							<span className="ui__type-value">{sizes[entry.token] ?? ''}</span>
						</div>
					))}
					<div className="ui__type">
						<span className="ui__type-name">--text-scale</span>
						<span className="ui__type-value">
							{FONT_SIZE_SCALES[size]} · {size}
						</span>
						<span className="ui__hint">{FONT_SIZES.join(' · ')}</span>
					</div>
				</div>
			</Group>

			<Group title="Spacing" classes="--space-1 … --space-8">
				<Row>
					{SPACES.map((step) => (
						<span key={step} className="ui__space">
							<span className="ui__space-bar" style={{ width: `var(--space-${step})` }} />
							{step} · {value(`--space-${step}`)}
						</span>
					))}
				</Row>
			</Group>

			<Group title="Radius" classes="--radius-sm · --radius-md · --radius-lg · --radius-pill">
				<Row>
					{RADII.map((entry) => (
						<span key={entry.token} className="ui__space">
							<span className="ui__radius" style={{ borderRadius: `var(${entry.token})` }} />
							{entry.label}
						</span>
					))}
				</Row>
			</Group>

			<Group title="Elevation" classes="--shadow-sm · --shadow-md">
				<Row>
					<span className="card" style={{ padding: 'var(--space-5)', boxShadow: 'var(--shadow-sm)' }}>
						--shadow-sm
					</span>
					<span className="card" style={{ padding: 'var(--space-5)', boxShadow: 'var(--shadow-md)' }}>
						--shadow-md
					</span>
				</Row>
			</Group>
		</Section>
	)
}
