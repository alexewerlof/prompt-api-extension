import { TriangleAlert, X } from 'lucide-react'

/** One button the box draws. The label and the emphasis are decided in `core/page-access`. */
export interface PageAccessAction {
	label: string
	primary: boolean
	onClick: () => void
}

/**
 * The page-access question above the composer: a sentence, and the actions that answer it.
 *
 * It is a sentence and a row of actions rather than a one-line bar, because the choice it
 * asks for is not one-click: a permanent grant is a site-wide decision the user should read
 * before making, the one-page route is a different gesture in a different place, and a
 * toolbar click on a page already here asks which version to keep. The actions therefore sit
 * under the sentence, at its own left edge, instead of floating beside it in a panel this
 * narrow.
 *
 * The component lays out buttons and nothing else: which buttons exist, what they say and
 * which one is primary all come from `describePageAccess`, so the wording has one home.
 * Dismissing (the X) is the same decision as Cancel, and the caller passes one handler for
 * both so the two can never drift.
 */
export function PageAccessBox({
	message,
	actions,
	onDismiss,
}: {
	message: string
	actions: PageAccessAction[]
	onDismiss: () => void
}) {
	return (
		<div className="page-access">
			<TriangleAlert size={18} className="page-access__icon" />
			<div className="page-access__body">
				<p className="page-access__text">{message}</p>
				<div className="page-access__actions">
					{actions.map((action) => (
						<button
							key={action.label}
							type="button"
							className={`button button--sm${action.primary ? ' button--primary' : ' button--ghost'}`}
							onClick={action.onClick}
						>
							{action.label}
						</button>
					))}
				</div>
			</div>
			<button
				type="button"
				className="button button--ghost button--icon button--sm page-access__close"
				onClick={onDismiss}
				title="Dismiss"
				aria-label="Dismiss the page request"
			>
				<X size={13} />
			</button>
		</div>
	)
}
