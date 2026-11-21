import { useCallback, useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { AppSettings } from '../core/types'
import { HOST_ACCESS_COPY, describeOriginUse, optionalOrigins, originSite, originUsesFrom } from '../core/host-access'
import { getManifest } from '../platform/chrome'
import {
	listGrantedOrigins,
	onHostAccessChanged,
	removeHostAccess,
	supportsOriginListing,
} from '../platform/permissions'
import { SettingsCard } from './SettingsCard'

/** What the browser has answered so far: a read is in flight, a list, or a refusal. */
type OriginListing = { state: 'loading' } | { state: 'ready'; origins: string[] } | { state: 'failed' }

/**
 * The sites this extension may read, one row per grant, each removable.
 *
 * A grant is made elsewhere — Chrome's prompt when a provider is saved, or when a page joins a
 * chat — and this page only ever gives one up. That is why it never offers to add: the prompt
 * that asks for a site belongs to the thing that needs it, so a user who lands here and finds a
 * site missing knows to save the server or add the page, and the row appears once they have.
 *
 * The state is the browser's answer, not a copy of the settings: `originUsesFrom` only says
 * which configured server reaches each grant, and a grant no server explains is still listed,
 * because a stale grant is exactly what this page exists to find.
 */
export function SiteAccessSection({ settings }: { settings: AppSettings }) {
	const [listing, setListing] = useState<OriginListing>({ state: 'loading' })
	const [confirming, setConfirming] = useState<string | null>(null)
	const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
	/** The newest read wins: two in flight at once is ordinary under StrictMode and on a grant. */
	const readSequence = useRef(0)

	const supported = supportsOriginListing()

	const refresh = useCallback(async () => {
		const read = ++readSequence.current
		const origins = await listGrantedOrigins()
		if (read !== readSequence.current) return
		setListing(origins === null ? { state: 'failed' } : { state: 'ready', origins })
	}, [])

	useEffect(() => {
		if (!supported) return
		void refresh()
		// A grant made in another window, or revoked in Chrome's own site settings, changes this
		// list with no click here. Re-reading is the whole handler: the browser owns the answer.
		return onHostAccessChanged(() => void refresh())
	}, [supported, refresh])

	const remove = async (origin: string) => {
		setConfirming(null)
		const site = originSite(origin)
		const removed = await removeHostAccess(origin)
		if (!removed) {
			setNotice({ ok: false, text: HOST_ACCESS_COPY.failed(site) })
			return
		}
		// Take the row away now rather than at the end of the round trip `onRemoved` makes, and
		// leave the list alone if the event already got there first.
		setListing((current) =>
			current.state === 'ready'
				? { state: 'ready', origins: current.origins.filter((entry) => entry !== origin) }
				: current,
		)
		setNotice({ ok: true, text: HOST_ACCESS_COPY.removed(site) })
	}

	if (!supported) {
		return (
			<div className="section">
				<div className="notice">{HOST_ACCESS_COPY.unavailable}</div>
			</div>
		)
	}

	const uses = originUsesFrom(settings)
	// A host the manifest requires cannot be removed, so it is not part of this list.
	const origins =
		listing.state === 'ready' ? optionalOrigins(listing.origins, getManifest().host_permissions ?? []) : []

	return (
		<div className="section">
			<SettingsCard title="Granted sites" hint={HOST_ACCESS_COPY.hint}>
				{listing.state === 'loading' ? (
					<p className="section__intro">{HOST_ACCESS_COPY.loading}</p>
				) : listing.state === 'failed' ? (
					<div className="notice notice--bad">{HOST_ACCESS_COPY.readFailed}</div>
				) : origins.length === 0 ? (
					<p className="empty-text">{HOST_ACCESS_COPY.empty}</p>
				) : (
					<div className="rows">
						{origins.map((pattern) => {
							const site = originSite(pattern)
							const use = uses.get(pattern)
							const awaitingAnswer = confirming === pattern
							return (
								<div key={pattern} className="row-item">
									<div className="row-item__text">
										{/* The pattern as it is held, in the page's own type: this is a list of
										    addresses, not a document, and Chrome renders its rows the same way. A
										    code chip on every row turned the list into a wall of boxes. */}
										<div className="row-item__title">{pattern}</div>
										{/* The question takes the second line's place, so the row that asks is the
										    row the answer is about. A grant no server explains has no second line
										    to lose, and gains one while it asks. */}
										{awaitingAnswer ? (
											<span className="row-item__desc">{HOST_ACCESS_COPY.confirm(site)}</span>
										) : use ? (
											<span className="row-item__desc">{describeOriginUse(use)}</span>
										) : null}
									</div>
									<div className="row-item__control">
										{awaitingAnswer ? (
											<>
												<button
													type="button"
													className="button button--danger button--sm"
													onClick={() => void remove(pattern)}
												>
													Remove
												</button>
												<button
													type="button"
													className="button button--ghost button--sm"
													onClick={() => setConfirming(null)}
												>
													Cancel
												</button>
											</>
										) : (
											/* The action is a glyph, the way every other row's delete is in this
											    app (memory, templates, the model table): the word repeated down
											    eleven rows is what made this list look unlike the rest of it.
											    The name it needs is in `title` and `aria-label`. */
											<button
												type="button"
												className="button button--ghost button--icon button--sm"
												title={HOST_ACCESS_COPY.removeTitle(site)}
												aria-label={HOST_ACCESS_COPY.removeTitle(site)}
												onClick={() => setConfirming(pattern)}
											>
												<Trash2 size={14} />
											</button>
										)}
									</div>
								</div>
							)
						})}
					</div>
				)}
			</SettingsCard>

			{notice && <div className={`notice ${notice.ok ? 'notice--good' : 'notice--bad'}`}>{notice.text}</div>}
		</div>
	)
}
