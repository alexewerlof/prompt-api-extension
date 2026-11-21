import { FileText, MessageCircleMore, Search, Trash2, X } from 'lucide-react'
import { PageAccessBox } from '../../app/components/PageAccessBox'
import { Col, Group, Section } from '../showcase'

/**
 * The overlays: the history drawer, the site-access box and the slash menu.
 *
 * The drawer and the slash menu are drawn in place rather than opened, because they are
 * positioned against the panel edge; the access box is the real component, since its wording
 * comes from `describePageAccess`.
 */
export function Dialogs() {
	return (
		<Section
			id="dialogs"
			title="Overlays"
			note={
				<>
					The drawer is the only dialog in the app. The site-access box is a block above the composer rather
					than a modal, so it never takes the focus away from the prompt.
				</>
			}
		>
			<Group title="History drawer" classes=".drawer · __backdrop · __panel · __header · __list · .history">
				<div
					style={{ position: 'relative', height: 320, overflow: 'hidden', borderRadius: 'var(--radius-md)' }}
				>
					<div className="drawer" style={{ position: 'absolute' }}>
						<div className="drawer__backdrop" />
						<div className="drawer__panel">
							<div className="drawer__header">
								<MessageCircleMore size={16} className="drawer__icon" />
								<span>Chats</span>
								<span className="spacer" />
								<button
									type="button"
									className="button button--ghost button--icon button--sm"
									aria-label="Close"
								>
									<X size={14} />
								</button>
							</div>
							<div className="drawer__list">
								<div className="history history--current">
									<button type="button" className="history__main">
										<span className="history__icon">
											<MessageCircleMore size={14} />
										</span>
										<span className="history__body">
											<span className="history__title">Example Pricing</span>
											<span className="history__meta" title="3 messages · 1 page · 4 KB stored">
												just now · 3 messages · 1 file · 4 KB
											</span>
										</span>
									</button>
								</div>
								<div className="history">
									<button type="button" className="history__main">
										<span className="history__icon">
											<MessageCircleMore size={14} />
										</span>
										<span className="history__body">
											<span className="history__title">Standing desk notes</span>
											<span className="history__meta">
												2 days ago · 8 messages · 3 files · 12 KB
											</span>
										</span>
									</button>
									<button
										type="button"
										className="button button--ghost button--icon button--sm hover-action"
										aria-label="Delete chat"
										style={{ opacity: 1 }}
									>
										<Trash2 size={13} />
									</button>
								</div>
								<div className="history">
									<button type="button" className="history__main">
										<span className="history__icon">
											<FileText size={14} />
										</span>
										<span className="history__body">
											<span className="history__title">
												A chat whose title is long enough to ellipsise
											</span>
											<span className="history__meta">11/3/2026 · 21 messages · 96 KB</span>
										</span>
									</button>
								</div>
							</div>
						</div>
					</div>
				</div>
			</Group>

			<Group title="Page access" classes=".page-access · __icon · __body · __text · __actions · __close">
				<Col>
					<PageAccessBox
						message="Adding the page this way gives permanent permission to read and change your data on example.com. For a one-off temporary permission, right-click on the page and choose “Add to chat”."
						actions={[
							{ label: 'Continue', primary: false, onClick: () => undefined },
							{ label: 'Cancel', primary: false, onClick: () => undefined },
						]}
						onDismiss={() => undefined}
					/>
					<PageAccessBox
						message="This page is already in this chat as p1. Replace it with the version on screen, or add that version as a copy beside it?"
						actions={[
							{ label: 'Replace', primary: true, onClick: () => undefined },
							{ label: 'Add a copy', primary: false, onClick: () => undefined },
							{ label: 'Cancel', primary: false, onClick: () => undefined },
						]}
						onDismiss={() => undefined}
					/>
				</Col>
			</Group>

			<Group title="Slash menu" classes=".slash · .slash__item">
				<div style={{ position: 'relative', height: 200 }}>
					<div className="slash" style={{ position: 'absolute', inset: 'auto 0 0' }}>
						<button type="button" className="slash__item">
							<Search size={13} />
							<span>Summarise a page</span>
							<span className="spacer" />
							<code className="inline-code">/summarise</code>
						</button>
						<button type="button" className="slash__item">
							<FileText size={13} />
							<span>Extract the key points</span>
							<span className="spacer" />
							<code className="inline-code">/points</code>
						</button>
					</div>
				</div>
			</Group>

			<Group title="Prompt queue" classes=".composer__queue · __label · __item · __text · __remove">
				<div className="composer__queue">
					<span className="composer__queue-label">Queued · 2</span>
					<div className="composer__queue-item">
						<span className="composer__queue-text">
							And what does the changelog say about the free plan?
						</span>
						<button
							type="button"
							className="button button--ghost button--icon button--sm composer__queue-remove"
							aria-label="Remove queued prompt"
						>
							<Trash2 size={13} />
						</button>
					</div>
					<div className="composer__queue-item">
						<FileText size={13} className="composer__queue-template" />
						<span className="composer__queue-text">
							Compare both pages and list what changed between the two captures.
						</span>
						<button
							type="button"
							className="button button--ghost button--icon button--sm composer__queue-remove"
							aria-label="Remove queued prompt"
						>
							<Trash2 size={13} />
						</button>
					</div>
				</div>
			</Group>

			<Group title="Composer error row" classes=".composer__error · .notice__link">
				<Col>
					<div className="composer__error">The model is not loaded in the server yet.</div>
					{/* A refusal links the one place that fixes it, so the gallery has to show the row
					    ending in a link and a dismiss rather than only the bare sentence. */}
					<div className="composer__error">
						Add a provider in{' '}
						<button type="button" className="notice__link">
							Settings
						</button>{' '}
						before adding a page.
						<span className="spacer" />
						<button type="button" className="button button--ghost button--icon button--sm">
							<X size={13} />
						</button>
					</div>
				</Col>
			</Group>
		</Section>
	)
}
