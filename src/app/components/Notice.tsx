import type { AriaRole, ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react'

/**
 * What a notice means. It follows how badly the gap hurts: `bad` for something the app cannot do
 * until the user acts, `warn` for something switched off or cut short that still leaves the chat
 * usable, `good` for a write that landed, and `info` for a fact that is simply the case.
 */
export type NoticeTone = 'info' | 'good' | 'warn' | 'bad'

/**
 * Where a notice lives — a row inside a card (no shape), a strip above a region, a line above a
 * list inside a pane, a box inside a menu body, or an undo row.
 */
export type NoticeShape = 'strip' | 'inline' | 'box' | 'undo'

/** The glyph each tone draws. The tone is the fact, so the glyph follows it rather than a caller. */
const TONE_ICONS: Record<NoticeTone, LucideIcon> = {
	info: Info,
	good: CircleCheck,
	warn: TriangleAlert,
	bad: CircleAlert,
}

/**
 * One notice: a tone, a shape, an optional row of actions and an optional dismiss.
 *
 * The `.notice` atom is the kit's (`styles/kit/feedback.css`) and this is the only place that
 * draws it, so a change to how the app says "something is off" lands on every surface at once
 * instead of on the two or three a reader happened to grep. A surface may position a notice and
 * may put its own classes on it, but the look is here.
 *
 * The icon is the tone's, because a caller passing `TriangleAlert` beside `notice--good` is a
 * contradiction that no test could catch. `icon` overrides it for the rare notice whose subject
 * is worth drawing (a paste, a page), and `icon={false}` draws none.
 *
 * `actions` are the controls that answer the notice, and `onDismiss` closes it: both sit after
 * the body, on the trailing edge, and the body takes the free space between them.
 */
export function Notice({
	tone = 'info',
	shape,
	icon,
	role,
	className,
	actions,
	onDismiss,
	dismissLabel = 'Dismiss',
	children,
}: {
	tone?: NoticeTone
	shape?: NoticeShape
	/** Overrides the tone's glyph; `false` draws none. */
	icon?: LucideIcon | false
	/** `alert` for a failure the user must know about, `status` for a line that changes as work runs. */
	role?: AriaRole
	className?: string
	/** The controls that answer this notice, in their own order and with their own emphasis. */
	actions?: ReactNode
	onDismiss?: () => void
	dismissLabel?: string
	children: ReactNode
}) {
	const Glyph = icon === false ? null : (icon ?? TONE_ICONS[tone])
	const classes = ['notice', `notice--${tone}`, shape && `notice--${shape}`, className].filter(Boolean).join(' ')

	return (
		<div className={classes} role={role}>
			{Glyph && <Glyph className="notice__icon" size={14} />}
			<div className="notice__body">{children}</div>
			{actions}
			{onDismiss && (
				<button
					type="button"
					className="button button--ghost button--icon button--sm"
					onClick={onDismiss}
					title={dismissLabel}
					aria-label={dismissLabel}
				>
					<X size={13} />
				</button>
			)}
		</div>
	)
}
