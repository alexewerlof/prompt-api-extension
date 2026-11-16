import { useState } from 'react'
import { FileText, MemoryStick, TriangleAlert, X } from 'lucide-react'
import { ContextMeter } from '../../app/components/ContextMeter'
import { Col, Grid, Group, Row, Section } from '../showcase'
import { contextSnapshot } from '../fixtures'

/**
 * Feedback: the one message strip in its three shapes and four tones, the progress line, the
 * context meter and the working dots.
 */
export function Feedback() {
	const [busy, setBusy] = useState(false)

	return (
		<Section
			id="feedback"
			title="Feedback"
			note={
				<>
					A notice is a tone plus a shape: a row inside a card, a strip above a region, or a line above a
					list. The panel's banners, Settings' notices and the file explorer's error line are this one atom —{' '}
					<code className="inline-code">styles/kit/feedback.css</code>.
				</>
			}
		>
			<Group title="Notice tones" classes=".notice · --good · --bad · --warn">
				<Col>
					<p className="notice">A plain notice, as it sits inside a card.</p>
					<p className="notice notice--good">Saved. The provider answered with 12 models.</p>
					<p className="notice notice--bad">Could not reach the server. Check the address and try again.</p>
					<p className="notice notice--warn">Plain HTTP sends the key in clear text on this network.</p>
				</Col>
			</Group>

			<Group title="Notice strip" classes=".notice--strip (the panel's banner)">
				<Col>
					<div className="notice notice--strip">
						<TriangleAlert size={14} />
						<span>No model is configured yet. Add a provider to get started.</span>
						<span className="spacer" />
						<button type="button" className="button button--sm">
							Set up a model
						</button>
					</div>
					<div className="notice notice--strip notice--bad">
						<TriangleAlert size={14} />
						<span>
							The server refused the request.
							<em> Right-click the page, choose “Add to chat”, then try again.</em>
						</span>
						<span className="spacer" />
						<button type="button" className="button button--sm">
							Retry
						</button>
						<button
							type="button"
							className="button button--ghost button--icon button--sm"
							aria-label="Dismiss"
						>
							<X size={13} />
						</button>
					</div>
					<div className="notice notice--strip notice--warn">
						<TriangleAlert size={14} />
						<span>
							Reached the limit of{' '}
							<button type="button" className="notice__link">
								4
							</button>{' '}
							tool steps for this answer.
						</span>
						<span className="spacer" />
						<button type="button" className="button button--primary button--sm">
							Continue
						</button>
						<button type="button" className="button button--ghost button--sm">
							Cancel
						</button>
					</div>
				</Col>
			</Group>

			<Group title="Notice inline and undo" classes=".notice--inline · .notice--undo">
				<Col>
					<p className="notice notice--inline notice--bad">
						EACCES: permission denied, delete '/etc/local-browser-ai'
					</p>
					<div className="notice notice--undo">
						<MemoryStick size={14} />
						<span>Deleted “Sandboxed tools”.</span>
						<span className="spacer" />
						<button type="button" className="button button--sm">
							Undo
						</button>
					</div>
				</Col>
			</Group>

			<Group title="Progress" classes=".progress-line · progress">
				<div className="progress-line">
					<span>Storage</span>
					<progress value={38} max={100} />
					<span>1.9 MB of 5 MB</span>
				</div>
			</Group>

			<Group title="Context meter" classes=".meter · __bar · __segment · __threshold · __label">
				<Col>
					<div style={{ display: 'flex', width: '100%', maxWidth: 420 }}>
						<ContextMeter snapshot={contextSnapshot} busy={busy} onCompact={() => setBusy(true)} />
					</div>
					<Row>
						<span className="meter__label">ok</span>
						<span className="meter__label meter__label--warn">warn</span>
						<span className="meter__label meter__label--danger">danger</span>
					</Row>
				</Col>
			</Group>

			<Group title="Working" classes=".typing">
				<span className="typing">
					<span />
					<span />
					<span />
				</span>
			</Group>

			<Grid>
				<Group title="Empty state" classes=".empty · __mark · __title · __subtitle · __examples">
					<div className="empty">
						<div className="empty__mark">
							<FileText size={20} />
						</div>
						<span className="empty__title">Ask about the page you are reading</span>
						<span className="empty__subtitle">
							Add a page from the toolbar, or right-click one and choose “Add to chat”.
						</span>
						<div className="empty__examples">
							<button type="button" className="empty__example">
								Summarise this page in three bullets.
							</button>
							<button type="button" className="empty__example">
								What does this page say about pricing?
							</button>
						</div>
					</div>
				</Group>

				<Group title="Empty line" classes=".empty-text · .popover__empty">
					<Col>
						<p className="empty-text">This directory is empty.</p>
						<p className="popover__empty">No pages in this chat.</p>
					</Col>
				</Group>
			</Grid>
		</Section>
	)
}
