import { useEffect, useState } from 'react'
import {
	BookMarked,
	Bot,
	CpuAi,
	FolderTree,
	Globe,
	MemoryStick,
	Notebook,
	Palette,
	Puzzle,
	Settings,
	Shield,
	Sparkles,
	SquareArrowOutUpRight,
	Wrench,
	type LucideIcon,
} from 'lucide-react'
import {
	SETTINGS_SECTIONS,
	parseSettingsHash,
	settingsSectionHash,
	type SettingsSectionId,
} from '../core/settings-routes'
import {
	extensionSiteDetailsUrl,
	extensionUrl,
	getManifest,
	openExtensionSiteDetails,
	openFiles,
	openPlatformSettings,
	platformSettingsUrl,
} from '../platform/chrome'
import { settingsStatusStore, settingsStore } from '../state/settings'
import { useStore } from '../app/useStore'
import { ProvidersSection } from './ProvidersSection'
import { PromptTemplatesSection } from './PromptTemplatesSection'
import { AgentsSection } from './AgentsSection'
import { ToolsSection } from './ToolsSection'
import { SkillsSection } from './SkillsSection'
import { MemorySection } from './MemorySection'
import { ContextSection } from './ContextSection'
import { GeneralSection } from './GeneralSection'
import { AppearanceSection } from './AppearanceSection'
import { SiteAccessSection } from './SiteAccessSection'

/** Every section needs an icon; a missing entry is a type error rather than a blank rail. */
const SECTION_ICONS: Record<SettingsSectionId, LucideIcon> = {
	general: Settings,
	appearance: Palette,
	providers: CpuAi,
	templates: BookMarked,
	agents: Bot,
	tools: Wrench,
	skills: Sparkles,
	memory: MemoryStick,
	context: Notebook,
	sites: Globe,
}

/* The rows after the divider leave the sections. Two of them leave the extension for Chrome's
 * own pages — shortcuts, updates and site access live there and cannot be reproduced here, so
 * they carry the trailing external-link glyph Chrome uses. The first one stays inside it: the
 * file explorer is a page of this extension, and it belongs a click away from the settings that
 * describe the tree, not behind a hand-edited URL. */
const RAIL_LINK_UNAVAILABLE = 'Available in the installed extension.'

interface RailLink {
	label: string
	/** The row's own icon, leading it like a section row's icon and never replaced. */
	icon: LucideIcon
	/** Whether the row can open anything here. A `chrome://` page needs an extension id to name. */
	available: boolean
	/** Whether the row leaves the extension, which is what the trailing glyph says. */
	leaves: boolean
	open: () => Promise<void>
}

function railLinks(): RailLink[] {
	return [
		{
			label: 'Files',
			icon: FolderTree,
			// The explorer is this extension's own page, so it resolves everywhere.
			available: true,
			leaves: false,
			open: openFiles,
		},
		{
			label: 'Platform Settings…',
			icon: Puzzle,
			available: platformSettingsUrl() !== null,
			leaves: true,
			open: openPlatformSettings,
		},
		{
			label: 'Privacy and security…',
			icon: Shield,
			available: extensionSiteDetailsUrl() !== null,
			leaves: true,
			open: openExtensionSiteDetails,
		},
	]
}

/**
 * The canonical URL of a section: the bare page for General, `#<id>` for anything else.
 *
 * Built through `URL` because assigning an empty string to `hash` *removes* the fragment,
 * whereas `history.replaceState(null, '', '')` would resolve to the page root and lose the
 * whole file name.
 */
function sectionUrl(section: SettingsSectionId): string {
	const url = new URL(window.location.href)
	url.hash = settingsSectionHash(section)
	return url.href
}

export function SettingsApp() {
	const status = useStore(settingsStatusStore)
	const settings = useStore(settingsStore)
	const [section, setSection] = useState<SettingsSectionId>(() => parseSettingsHash(window.location.hash))
	const manifest = getManifest()

	useEffect(() => {
		// Rewrite a hand-typed or stale fragment so the URL always names the open section.
		// `replaceState` leaves no history entry, so Back still walks the sections the user
		// actually visited.
		const sync = () => {
			const next = parseSettingsHash(window.location.hash)
			const canonical = sectionUrl(next)
			if (window.location.href !== canonical) window.history.replaceState(null, '', canonical)
			setSection(next)
		}
		sync()
		// `hashchange` covers an URL edited by hand; `popstate` covers Back and Forward.
		window.addEventListener('hashchange', sync)
		window.addEventListener('popstate', sync)
		return () => {
			window.removeEventListener('hashchange', sync)
			window.removeEventListener('popstate', sync)
		}
	}, [])

	const openSection = (id: SettingsSectionId) => {
		const url = sectionUrl(id)
		if (window.location.href !== url) window.history.pushState(null, '', url)
		setSection(id)
	}

	if (status !== 'ready') return <div className="boot">Loading settings…</div>

	return (
		<div className="page page--settings settings">
			<nav className="settings__nav" aria-label="Settings sections">
				<div className="settings__brand">
					<img
						className="settings__brand-icon"
						src={extensionUrl('images/icon-32.png')}
						alt=""
						width={24}
						height={24}
					/>
					<span className="settings__brand-label">{manifest.name}</span>
				</div>
				{SETTINGS_SECTIONS.map((entry) => {
					const Icon = SECTION_ICONS[entry.id]
					return (
						<button
							key={entry.id}
							type="button"
							className={`nav-row nav-row--rail settings__nav-item${section === entry.id ? ' nav-row--selected' : ''}`}
							aria-current={section === entry.id ? 'page' : undefined}
							title={entry.label}
							onClick={() => openSection(entry.id)}
						>
							<Icon size={20} />
							<span className="settings__nav-label">{entry.label}</span>
						</button>
					)
				})}
				<hr className="settings__divider" />
				{railLinks().map((link) => {
					const Icon = link.icon
					return (
						<button
							key={link.label}
							type="button"
							className="nav-row nav-row--rail settings__nav-action"
							title={link.available ? link.label : RAIL_LINK_UNAVAILABLE}
							aria-label={link.label}
							disabled={!link.available}
							onClick={() => void link.open()}
						>
							<Icon size={20} />
							<span className="settings__nav-label">{link.label}</span>
							{/* Leaving Settings for a Chrome page is said by a trailing external-link glyph,
							 * the way Chrome marks its own Extensions row. It goes with the label when the
							 * rail collapses to icons. */}
							{link.leaves && (
								<SquareArrowOutUpRight size={16} className="settings__nav-icon--trailing" />
							)}
						</button>
					)
				})}
			</nav>

			<main className="settings__content">
				<div className="settings__column">
					{section === 'general' && <GeneralSection settings={settings} />}
					{section === 'appearance' && <AppearanceSection settings={settings} />}
					{section === 'providers' && <ProvidersSection settings={settings} />}
					{section === 'templates' && <PromptTemplatesSection settings={settings} />}
					{section === 'agents' && <AgentsSection />}
					{section === 'tools' && <ToolsSection settings={settings} />}
					{section === 'skills' && <SkillsSection />}
					{section === 'memory' && <MemorySection settings={settings} />}
					{section === 'context' && <ContextSection settings={settings} />}
					{section === 'sites' && <SiteAccessSection settings={settings} />}
				</div>
			</main>
		</div>
	)
}
