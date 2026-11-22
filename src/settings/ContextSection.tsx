import type { AppSettings } from '../core/types'
import { SYSTEM_PROMPT_PATH, USER_SYSTEM_PROMPT_PATH } from '../core/fs/locations'
import { updateSettings } from '../state/settings'
import { FileLink } from './FileLink'
import { RangeField } from './fields'
import { SettingsCard } from './SettingsCard'

export function ContextSection({ settings }: { settings: AppSettings }) {
	const context = settings.context
	return (
		<div className="section">
			<p className="section__intro">
				The context window is shared by the system prompt, the added pages, earlier turns and the answer. When
				usage passes the compaction threshold, the oldest turns are summarized so the conversation can continue.
			</p>

			<SettingsCard
				title="System prompt"
				hint="Two files. The shipped one says what the code expects the model to do with the tools it is given, and an agent appends its own paragraph to it. Your own is added after both, once at the start of each answer."
			>
				<div className="rows">
					<div className="row-item">
						<div className="row-item__text">
							<div className="row-item__title">/usr/share/system.md</div>
							<span className="row-item__desc">
								Fixed by the build and shared by every agent. Sent first on every request, before the
								instructions of the agent answering it.
							</span>
						</div>
						<FileLink path={SYSTEM_PROMPT_PATH} />
					</div>
					<div className="row-item">
						<div className="row-item__text">
							<div className="row-item__title">~/system.md</div>
							<span className="row-item__desc">
								Your own instructions, appended after the shared prompt. Whatever it says is sent with
								every request; the model can never write it, and its notes go to ~/memory instead.
							</span>
						</div>
						<FileLink path={USER_SYSTEM_PROMPT_PATH} />
					</div>
				</div>
			</SettingsCard>

			<SettingsCard title="Compaction">
				<RangeField
					label="Compact at"
					min={0.5}
					max={0.95}
					step={0.05}
					value={context.compactionThreshold}
					format={(value) => `${Math.round(value * 100)}%`}
					onChange={(compactionThreshold) =>
						updateSettings((current) => ({
							...current,
							context: { ...current.context, compactionThreshold },
						}))
					}
					hint="A percentage of the window. Lower means more, smaller summaries."
				/>
				<RangeField
					label="Keep recent turns"
					min={1}
					max={12}
					step={1}
					value={context.keepRecentTurns}
					format={(value) => `${value} turns`}
					onChange={(keepRecentTurns) =>
						updateSettings((current) => ({
							...current,
							context: { ...current.context, keepRecentTurns },
						}))
					}
					hint="Recent turns are never summarized."
				/>
				<RangeField
					label="Reserve for the answer"
					min={0.05}
					max={0.5}
					step={0.05}
					value={context.outputReserveRatio}
					format={(value) => `${Math.round(value * 100)}%`}
					onChange={(outputReserveRatio) =>
						updateSettings((current) => ({
							...current,
							context: { ...current.context, outputReserveRatio },
						}))
					}
				/>
			</SettingsCard>
		</div>
	)
}
