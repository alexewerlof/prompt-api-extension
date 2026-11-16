import { useEffect, useState, type ComponentType } from 'react'
import {
	Bell,
	Compass,
	FileText,
	Layers,
	LayoutGrid,
	MessageCircleMore,
	Monitor,
	Moon,
	Palette,
	SlidersHorizontal,
	Sun,
	Table2,
} from 'lucide-react'
import { applyAppearance } from '../core/appearance'
import { FONT_SIZES } from '../core/settings'
import type { FontSize } from '../core/types'
import { ChatParts } from './sections/ChatParts'
import { Containers } from './sections/Containers'
import { Controls } from './sections/Controls'
import { Data } from './sections/Data'
import { Dialogs } from './sections/Dialogs'
import { Feedback } from './sections/Feedback'
import { Foundations } from './sections/Foundations'
import { MarkdownSection } from './sections/MarkdownSection'
import { Navigation } from './sections/Navigation'

type Theme = 'system' | 'light' | 'dark'

const THEMES: Array<{ value: Theme; label: string; icon: typeof Sun }> = [
	{ value: 'system', label: 'System', icon: Monitor },
	{ value: 'light', label: 'Light', icon: Sun },
	{ value: 'dark', label: 'Dark', icon: Moon },
]

/**
 * The sections, in reading order: tokens first, then atoms, then compositions.
 *
 * `render` takes the text size because the token table draws itself at the live scale; a
 * component that needs nothing takes no argument and is passed as-is.
 */
const SECTIONS: Array<{
	id: string
	label: string
	icon: typeof Sun
	render: ComponentType<{ size: FontSize }>
}> = [
	{ id: 'foundations', label: 'Foundations', icon: Palette, render: Foundations },
	{ id: 'controls', label: 'Controls', icon: SlidersHorizontal, render: () => <Controls /> },
	{ id: 'navigation', label: 'Navigation', icon: Compass, render: () => <Navigation /> },
	{ id: 'feedback', label: 'Feedback', icon: Bell, render: () => <Feedback /> },
	{ id: 'containers', label: 'Containers', icon: LayoutGrid, render: () => <Containers /> },
	{ id: 'data', label: 'Data', icon: Table2, render: () => <Data /> },
	{ id: 'chat', label: 'Chat', icon: MessageCircleMore, render: () => <ChatParts /> },
	{ id: 'markdown', label: 'Markdown', icon: FileText, render: () => <MarkdownSection /> },
	{ id: 'dialogs', label: 'Overlays', icon: Layers, render: () => <Dialogs /> },
]

const DEFAULT_SECTION = SECTIONS[0]?.id ?? ''

/** The section named by the fragment, or the first one when it names nothing we know. */
function sectionFromHash(): string {
	const id = window.location.hash.slice(1)
	return SECTIONS.some((entry) => entry.id === id) ? id : DEFAULT_SECTION
}

/**
 * The component gallery.
 *
 * **One section per view, chosen by the fragment** (`ui.html#controls`), so a page is
 * something you can photograph: a single section is one screen or two, and a screenshot of it
 * is the whole of it. Everything on one long page cannot be snapshotted — the column was
 * 13,000 px tall, and a capture either clipped it or stitched it wrong — and a picture is the
 * main thing this page is for while a component is being changed.
 *
 * It is still **one bundle and one document**: the rail switches the rendered section without a
 * reload, and `main.tsx` loads all four surface stylesheets at once, so a rule that escapes its
 * page still shows up here. The four shells appear inside `#containers`.
 *
 * Nothing is driven by storage, a model or a tab: the samples come from `fixtures.ts`, and the
 * two bar controls — text size and theme — go through the same `applyAppearance` the app uses.
 *
 * It is deployed but unlinked: no manifest key, no button, and nothing navigates to it. It is a
 * development surface that happens to ship, so a built extension can be inspected with
 * `chrome-extension://<id>/ui.html` exactly as the harness serves `/ui.html`.
 */
export function UiApp() {
	const [theme, setTheme] = useState<Theme>('system')
	const [size, setSize] = useState<FontSize>('medium')
	const [section, setSection] = useState(sectionFromHash)

	useEffect(() => {
		applyAppearance(document.documentElement, { theme, submitKey: 'enter', fontSize: size })
	}, [theme, size])

	// The fragment is the route: a rail click writes it, and Back or a hand-typed URL reads it.
	useEffect(() => {
		const sync = () => {
			const next = sectionFromHash()
			setSection(next)
			// A new page starts at the top; an unknown or empty fragment is rewritten so the URL
			// always names the section on screen.
			window.scrollTo(0, 0)
			if (window.location.hash.slice(1) !== next) window.history.replaceState(null, '', `#${next}`)
		}
		sync()
		window.addEventListener('hashchange', sync)
		return () => window.removeEventListener('hashchange', sync)
	}, [])

	const current = SECTIONS.find((entry) => entry.id === section) ?? SECTIONS[0]
	const Render = current?.render ?? (() => null)

	return (
		<div className="page page--scroll ui">
			<header className="ui__bar">
				<span className="ui__brand">
					<Palette size={18} />
					Component gallery
				</span>
				<span className="ui__hint">
					Deployed, unlinked. One section per view; every sample is drawn by the class the app uses.
				</span>
				<div className="ui__controls">
					<label className="ui__control">
						Text size
						<span className="select-wrap">
							<select
								className="select"
								style={{ width: 130 }}
								value={size}
								onChange={(event) => setSize(event.target.value as FontSize)}
							>
								{FONT_SIZES.map((value) => (
									<option key={value} value={value}>
										{value}
									</option>
								))}
							</select>
						</span>
					</label>
					{/* The two controls that change a component's shape rather than its content: the
					    type scale above, and the palette here. `data-theme` is the attribute every
					    surface reads, so one click repaints every sample on the page. */}
					<div className="segmented ui__theme" role="group" aria-label="Theme">
						{THEMES.map((entry) => {
							const Icon = entry.icon
							const selected = theme === entry.value
							return (
								<button
									key={entry.value}
									type="button"
									className="segmented__item"
									aria-pressed={selected}
									aria-label={`${entry.label} theme`}
									title={`${entry.label} theme`}
									onClick={() => setTheme(entry.value)}
								>
									<Icon size={13} />
									<span className="ui__theme-label">{entry.label}</span>
								</button>
							)
						})}
					</div>
				</div>
			</header>

			<div className="ui__layout">
				<nav className="ui__rail" aria-label="Sections">
					{SECTIONS.map((entry) => {
						const Icon = entry.icon
						const selected = entry.id === section
						return (
							<a
								key={entry.id}
								className={`nav-row nav-row--rail${selected ? ' nav-row--selected' : ''}`}
								aria-current={selected ? 'page' : undefined}
								href={`#${entry.id}`}
								title={entry.label}
							>
								<Icon size={20} />
								<span className="ui__rail-label">{entry.label}</span>
							</a>
						)
					})}
				</nav>

				<main className="ui__body">
					<div className="ui__columns" key={current?.id}>
						<Render size={size} />
					</div>
				</main>
			</div>
		</div>
	)
}
