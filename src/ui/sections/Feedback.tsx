import { useState } from 'react'
import { FileText, Lock } from 'lucide-react'
import { ContextMeter } from '../../app/components/ContextMeter'
import { Notice } from '../../app/components/Notice'
import { Col, Grid, Group, Row, Section } from '../showcase'
import { contextSnapshot } from '../fixtures'

/**
 * Feedback: the one notice in its four shapes and four tones, the progress line, the context
 * meter and the working dots.
 */
export function Feedback() {
	const [busy, setBusy] = useState(false)

	return (
		<Section
			id="feedback"
			title="Feedback"
			note={
				<>
					A notice is a tone plus a shape: a row inside a card, a strip above a region, a line above a list,
					or a box inside a menu. The panel's banners, Settings' notices, the file explorer's error line and a
					menu's “nothing here yet” box are this one atom —{' '}
					<code className="inline-code">styles/kit/feedback.css</code>, drawn by{' '}
					<code className="inline-code">Notice.tsx</code>.
				</>
			}
		>
			<Group title="Notice tones" classes=".notice · --info · --good · --warn · --bad">
				<Col>
					<Notice>Nothing is wrong: the built-in tools are the only tool set there is.</Notice>
					<Notice tone="good">Saved. The provider answered with 12 models.</Notice>
					<Notice tone="warn">Plain HTTP sends the key in clear text on this network.</Notice>
					<Notice tone="bad">Could not reach the server. Check the address and try again.</Notice>
				</Col>
			</Group>

			<Group title="Notice strip" classes=".notice--strip (the panel's banner)">
				<Col>
					<Notice
						shape="strip"
						tone="bad"
						actions={
							<button type="button" className="button button--sm">
								Set up a model
							</button>
						}
					>
						No model is configured yet. Add a provider to get started.
					</Notice>
					<Notice
						shape="strip"
						tone="bad"
						onDismiss={() => undefined}
						actions={
							<button type="button" className="button button--sm">
								Retry
							</button>
						}
					>
						The server refused the request.
						<em> Right-click the page, choose “Add to chat”, then try again.</em>
					</Notice>
					<Notice
						shape="strip"
						tone="warn"
						actions={
							<>
								<button type="button" className="button button--primary button--sm">
									Continue
								</button>
								<button type="button" className="button button--ghost button--sm">
									Cancel
								</button>
							</>
						}
					>
						Reached the limit of{' '}
						<button type="button" className="notice__link">
							4
						</button>{' '}
						tool steps for this answer.
					</Notice>
				</Col>
			</Group>

			<Group title="Notice box" classes=".notice--box (an advisory inside a menu)">
				<Col>
					<Notice shape="box" tone="info">
						No MCP servers yet.
					</Notice>
					<Notice shape="box" tone="warn">
						The shell is off, so the model could not read a skill. Enable it in Settings → Tools.
					</Notice>
					<Notice shape="box" tone="bad">
						No models. Add a provider in Settings.
					</Notice>
				</Col>
			</Group>

			<Group title="Notice inline and undo" classes=".notice--inline · .notice--undo">
				<Col>
					<Notice shape="inline" tone="bad">
						EACCES: permission denied, delete &apos;/etc/passwd&apos;
					</Notice>
					<Notice
						shape="undo"
						actions={
							<button type="button" className="button button--sm">
								Undo
							</button>
						}
					>
						Deleted “Sandboxed tools”.
					</Notice>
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
				<Group title="Empty state" classes=".empty · __mark · __title · __subtitle · __examples · __actions">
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

				<Group title="Empty state with actions" classes=".empty · __actions">
					<div className="empty">
						<div className="empty__mark">
							<Lock size={20} />
						</div>
						<span className="empty__title">Open in another window</span>
						<span className="empty__subtitle">
							“Pricing notes” is open in another window. A chat can only be written from one window at a
							time.
						</span>
						<div className="empty__actions">
							<button type="button" className="button button--primary">
								Take over here
							</button>
							<button type="button" className="button">
								Start a new chat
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
