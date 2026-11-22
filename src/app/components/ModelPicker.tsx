import { useMemo, useState } from 'react'
import { ArrowRight, CircleCheck, MessageCircleMore, Star, TriangleAlert } from 'lucide-react'
import type { AppSettings, ModelModality, ModelRef } from '../../core/types'
import { insecureEndpoint } from '../../core/endpoint'
import { getProvider, modelLabel, modelTitle } from '../../core/settings'
import {
	getModelInfo,
	isContextWindowEstimated,
	isMaxOutputEstimated,
	modelContextWindow,
	modelDetailsFor,
	modelMaxOutputTokens,
} from '../../providers/catalog'
import { formatTokens } from '../../core/util'
import { useBarMenu } from '../menu-bar'
import { ModalityIcon, MODALITY_ICONS } from './ModalityIcon'
import { MenuButton } from './MenuButton'
import { Notice } from './Notice'
import { Popover } from './Popover'
import { SettingsButton } from './SettingsButton'

/** A token figure with the catalog's estimate mark, the same one the Settings table uses. */
function estimatedTokens(tokens: number, estimated: boolean): string {
	return `${estimated ? '~' : ''}${formatTokens(tokens)}`
}

/** The figures named in full, and the catalog's guess called a guess. */
function tokenTitle(context: string, output: string, estimated: boolean): string {
	const figures = `Context ${context} · Max output ${output}`
	if (!estimated) return figures
	return `${figures}. Estimated from the model catalog. Refresh for the server’s own figure.`
}

/** “Input: text, image · Output: text” — one sentence for the glyphs, read by a screen reader. */
function describeModalities(input: ModelModality[], output: ModelModality[]): string {
	const side = (values: ModelModality[]) => values.map((value) => MODALITY_ICONS[value].label).join(', ')
	return `Input: ${input.length > 0 ? side(input) : 'none'} · Output: ${output.length > 0 ? side(output) : 'none'}`
}

/**
 * The input and output modalities, one glyph each with the direction between them. A model
 * whose server reported nothing shows the dash Settings shows, so a row never guesses.
 */
function ModalityPair({ input, output }: { input: ModelModality[]; output: ModelModality[] }) {
	if (input.length === 0 && output.length === 0) {
		return (
			<span className="popover__item-muted" title="The server reported no modalities">
				—
			</span>
		)
	}

	const label = describeModalities(input, output)
	return (
		<span className="popover__item-modalities" role="img" aria-label={label} title={label}>
			{input.map((modality) => (
				<ModalityIcon
					key={modality}
					modality={modality}
					size={12}
					labelled={false}
					className="popover__item-modality"
				/>
			))}
			<ArrowRight className="popover__item-arrow" size={11} />
			{output.map((modality) => (
				<ModalityIcon
					key={modality}
					modality={modality}
					size={12}
					labelled={false}
					className="popover__item-modality"
				/>
			))}
		</span>
	)
}

/** The meta row's trigger, which is the picker's only one: it is also its id in `openMenuStore`. */
const MODEL_NAME_ID = 'composer__model'

/**
 * The picker itself: a search box and one group per provider. `Popover` mounts it only while
 * its menu is open, so the search starts empty on every open.
 */
function ModelMenu({
	settings,
	current,
	onSelect,
	onDefaultChange,
	onClose,
}: {
	settings: AppSettings
	current: ModelRef | null
	onSelect: (ref: ModelRef) => void
	onDefaultChange: (ref: ModelRef) => void
	onClose: () => void
}) {
	const [query, setQuery] = useState('')

	const groups = useMemo(() => {
		const needle = query.trim().toLowerCase()
		return settings.providers
			.map((provider) => ({
				provider,
				insecure: insecureEndpoint(provider.baseURL),
				models: provider.models
					.filter(
						(modelId) =>
							!needle ||
							modelId.toLowerCase().includes(needle) ||
							modelLabel(provider, modelId).toLowerCase().includes(needle) ||
							provider.label.toLowerCase().includes(needle),
					)
					.map((modelId) => {
						const details = modelDetailsFor(provider, modelId)
						return {
							modelId,
							details,
							contextWindow: modelContextWindow(provider, modelId),
							contextEstimated: isContextWindowEstimated(provider, modelId),
							maxOutputTokens: modelMaxOutputTokens(provider, modelId),
							maxOutputEstimated: isMaxOutputEstimated(provider, modelId),
							reasoning: getModelInfo(modelId).reasoning,
						}
					}),
			}))
			.filter((group) => group.models.length > 0)
	}, [settings.providers, query])

	return (
		<>
			<div className="popover__header">
				<input
					className="input input--compact"
					placeholder="Search models"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					autoFocus
				/>
				<SettingsButton section="providers" label="Manage model providers" onClose={onClose} />
			</div>
			<div className="popover__list">
				{/* Two different nothings: a search that found no model keeps the quiet line every
				    picker uses, while a provider list that is empty means nothing can answer at all. */}
				{groups.length === 0 &&
					(settings.providers.length === 0 ? (
						<Notice shape="box" tone="bad">
							No models. Add a provider in Settings.
						</Notice>
					) : (
						<p className="popover__empty">No models match.</p>
					))}
				{groups.map(({ provider, insecure, models }) => (
					<div key={provider.id} className="popover__group">
						<div className="popover__group-label">
							{/* The warning belongs to the server, not to a model: every model in the group is
							    reached the same way, so the group's heading is where it is said once. */}
							{insecure && (
								<span
									className="popover__group-warning"
									role="img"
									aria-label={insecure.summary}
									title={insecure.summary}
								>
									<TriangleAlert size={12} />
								</span>
							)}
							<span className="popover__group-name">{provider.label}</span>
						</div>
						{models.map(
							({
								modelId,
								details,
								contextWindow,
								contextEstimated,
								maxOutputTokens,
								maxOutputEstimated,
								reasoning,
							}) => {
								const selected = current?.providerId === provider.id && current.modelId === modelId
								const isDefault =
									settings.defaultModel?.providerId === provider.id &&
									settings.defaultModel.modelId === modelId
								const context = estimatedTokens(contextWindow, contextEstimated)
								const output = estimatedTokens(maxOutputTokens, maxOutputEstimated)
								// Named exactly as the provider table names its row, so the model the
								// user ticked there is recognisably the one they pick here.
								const title = modelTitle(provider, modelId)

								return (
									<div
										key={`${provider.id}:${modelId}`}
										className={`popover__model${selected ? ' popover__model--selected' : ''}`}
									>
										<button
											type="button"
											className="popover__item popover__item--model"
											onClick={() => {
												onSelect({ providerId: provider.id, modelId })
												onClose()
											}}
										>
											<span className="popover__item-row">
												<span className="popover__item-main" title={title}>
													{title}
												</span>
												{details?.state === 'loaded' && (
													<span
														className="popover__item-loaded"
														role="img"
														aria-label="Loaded in the server"
														title="Loaded in the server"
													>
														<CircleCheck size={13} />
													</span>
												)}
											</span>
											<span className="popover__item-facts">
												<span
													className="popover__item-token"
													title={tokenTitle(
														context,
														output,
														contextEstimated || maxOutputEstimated,
													)}
												>
													{context} / {output}
												</span>
												<ModalityPair
													input={details?.inputModalities ?? []}
													output={details?.outputModalities ?? []}
												/>
												{reasoning && (
													<span
														className="popover__item-reasoning"
														role="img"
														aria-label="Reasoning"
														title="This model has a reasoning effort"
													>
														<MessageCircleMore size={12} />
													</span>
												)}
											</span>
										</button>
										{/* One click makes this the model new chats start with — the same control the
										    provider table has, so the default is set where the model is chosen. */}
										{isDefault ? (
											<span
												className="popover__item-star popover__item-star--on"
												role="img"
												aria-label="Default model"
												title="Default model"
											>
												<Star size={13} fill="currentColor" />
											</span>
										) : (
											<button
												type="button"
												className="popover__item-star"
												title="Make default"
												aria-label={`Make ${modelId} the default model`}
												onClick={() => onDefaultChange({ providerId: provider.id, modelId })}
											>
												<Star size={13} />
											</button>
										)}
									</div>
								)
							},
						)}
					</div>
				))}
			</div>
		</>
	)
}

/**
 * The model in use, first in the composer's meta row: clicking the name opens the picker, which
 * is the only way in — the bar names menus and the row names what they are set to, so a second
 * `Model` item would say the same thing twice and spend a word of the bar doing it.
 *
 * The name is the one its server gave it, or the id when it gave none (`modelLabel`), and a
 * name that does not fit ellipsises through the kit's `.menu-item__value` carrying `Label (id)`
 * as its tooltip (`modelTitle`) — the text the picker's own rows and Settings' table draw, so
 * a truncated name is never a mystery and the panel never names one model two ways.
 */
export function ModelName({
	settings,
	current,
	onSelect,
	onDefaultChange,
}: {
	settings: AppSettings
	current: ModelRef | null
	onSelect: (ref: ModelRef) => void
	onDefaultChange: (ref: ModelRef) => void
}) {
	const menu = useBarMenu(MODEL_NAME_ID)
	const provider = current ? getProvider(settings, current.providerId) : undefined
	const label = current ? modelLabel(provider, current.modelId) || 'Choose model' : 'Choose model'
	const title = current ? modelTitle(provider, current.modelId) : label

	return (
		<Popover
			open={menu.open}
			onClose={menu.close}
			align="start"
			width={300}
			trigger={
				<MenuButton
					block={MODEL_NAME_ID}
					value={label}
					title={title}
					expanded={menu.open}
					onClick={menu.toggle}
				/>
			}
		>
			<ModelMenu
				settings={settings}
				current={current}
				onSelect={onSelect}
				onDefaultChange={onDefaultChange}
				onClose={menu.close}
			/>
		</Popover>
	)
}
