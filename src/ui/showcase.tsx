import type { ReactNode } from 'react'

/**
 * The three things every gallery entry has: a named section, one component per group with the
 * classes that draw it, and a framed sample.
 *
 * A sample is always drawn by the component's own class — there is no gallery-side styling of
 * a component anywhere in `src/ui/`, because a catalogue that paints its own copy of a button
 * is a catalogue that lies after the first change.
 */

export function Section({
	id,
	title,
	note,
	children,
}: {
	id: string
	title: string
	note: ReactNode
	children: ReactNode
}) {
	return (
		<section className="ui__section" id={id}>
			<h2 className="ui__section-title">{title}</h2>
			<p className="ui__section-note">{note}</p>
			{children}
		</section>
	)
}

/**
 * One component: its name, the classes it is drawn by, and a sample.
 *
 * `classes` is the point of the caption — it is what a reader greps for when they want to
 * change how the thing on screen looks.
 */
export function Group({
	title,
	classes,
	children,
	menu,
}: {
	title: string
	classes: string
	children: ReactNode
	/** A sample holding a popover needs the panel's anchor space to show it open. */
	menu?: boolean
}) {
	return (
		<div className="ui__group">
			<div className="ui__group-title">
				{title}
				<code>{classes}</code>
			</div>
			<div className={menu ? 'ui__sample ui__sample--menu' : 'ui__sample'}>{children}</div>
		</div>
	)
}

export function Row({ children }: { children: ReactNode }) {
	return <div className="ui__row">{children}</div>
}

export function Col({ children }: { children: ReactNode }) {
	return <div className="ui__col">{children}</div>
}

export function Grid({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 }) {
	return <div className={`ui__grid ui__grid--${cols}`}>{children}</div>
}
