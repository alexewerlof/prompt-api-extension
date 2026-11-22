import { useEffect, useState } from 'react'
import type { AppSettings } from '../core/types'
import { formatBytes } from '../core/util'
import { MAX_RUN_SECONDS, MIN_RUN_SECONDS, describeRunLimitWarning, formatRunLimitSeconds } from '../core/run-limit'
import { clearConversations, storageEstimate } from '../state/database'
import { updateSettings } from '../state/settings'
import { getManifest, openFiles } from '../platform/chrome'
import { Notice } from '../app/components/Notice'
import { SwitchRangeField } from './fields'
import { SettingsCard } from './SettingsCard'

export function GeneralSection({ settings }: { settings: AppSettings }) {
	const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null)
	const [cleared, setCleared] = useState(false)
	const manifest = getManifest()
	// A sentence about the current switches, not a stored one: it appears and disappears with the
	// setting that makes it true, so a dismissed warning cannot outlive the decision behind it.
	const limitWarning = describeRunLimitWarning(settings.context)

	useEffect(() => {
		void storageEstimate().then(setEstimate)
	}, [cleared])

	const deleteAllChats = async () => {
		await clearConversations()
		setCleared((value) => !value)
	}

	const updateContext = (patch: Partial<AppSettings['context']>) =>
		updateSettings((current) => ({ ...current, context: { ...current.context, ...patch } }))

	return (
		<div className="section">
			<SettingsCard
				title="Run limits"
				hint="A small model can get stuck in a tool loop. Either bound stops it and asks before spending another budget."
			>
				<SwitchRangeField
					label="Step limit"
					hint="Model calls before the answer stops."
					checked={settings.context.stepLimitEnabled}
					min={1}
					max={20}
					step={1}
					value={settings.context.maxToolSteps}
					format={(value) => String(value)}
					onChange={(maxToolSteps) => updateContext({ maxToolSteps })}
					onCheck={(stepLimitEnabled) => updateContext({ stepLimitEnabled })}
				/>
				<SwitchRangeField
					label="Time limit"
					hint="From the first token; approvals do not count."
					checked={settings.context.timeLimitEnabled}
					min={MIN_RUN_SECONDS}
					max={MAX_RUN_SECONDS}
					step={10}
					value={settings.context.maxRunSeconds}
					format={formatRunLimitSeconds}
					onChange={(maxRunSeconds) => updateContext({ maxRunSeconds })}
					onCheck={(timeLimitEnabled) => updateContext({ timeLimitEnabled })}
				/>
				{limitWarning && <Notice tone="warn">{limitWarning}</Notice>}
			</SettingsCard>

			<SettingsCard title="Data">
				<p className="section__intro">
					Chats are stored in this browser profile (IndexedDB). API keys are stored in extension storage and
					are never synced. No analytics are sent anywhere.
				</p>
				{estimate && (
					<div className="progress-line">
						<span>
							{formatBytes(estimate.usage)} used
							{estimate.quota ? ` of ${formatBytes(estimate.quota)} available` : ''}
						</span>
					</div>
				)}
				<div className="row" style={{ gap: 'var(--space-3)' }}>
					<button type="button" className="button" onClick={() => void openFiles()}>
						Explore files
					</button>
					<button type="button" className="button button--danger" onClick={() => void deleteAllChats()}>
						Delete all chats
					</button>
					{cleared && <span className="hint">Chats deleted.</span>}
				</div>
			</SettingsCard>

			<SettingsCard title="About">
				<p className="section__intro">
					{manifest.name} {manifest.version}. Page content is only read when you attach a tab, and is only
					sent to the provider you selected.
				</p>
				<div className="row" style={{ gap: 'var(--space-4)', flexWrap: 'wrap' }}>
					<a className="button button--sm" href="./privacy.txt" target="_blank" rel="noreferrer">
						Privacy
					</a>
					<a
						className="button button--sm"
						href="https://github.com/alexewerlof/local-browser-ai"
						target="_blank"
						rel="noreferrer"
					>
						Source code
					</a>
				</div>
			</SettingsCard>
		</div>
	)
}
