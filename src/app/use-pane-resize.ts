import {
	useCallback,
	useRef,
	useState,
	type Dispatch,
	type KeyboardEvent,
	type PointerEvent,
	type SetStateAction,
} from 'react'
import {
	DRAG_THRESHOLD,
	arrowOffset,
	clampSize,
	draggedSize,
	isResetGesture,
	pointerOffset,
	type ResizeAnchor,
	type ResizeAxis,
	type ResizeLimits,
} from './resize'

/** What the DOM says when a gesture starts. */
export interface PaneMeasurement {
	/** The region's size now, in pixels. */
	size: number
	/** Where the drag may stop. */
	limits: ResizeLimits
}

export interface PaneResizeOptions {
	/** Which way the line runs, which is also which arrow keys it owns. */
	axis: ResizeAxis
	/** Which edge of the shell the region is pinned to. */
	anchor: ResizeAnchor
	/** Read by a screen reader as the control's name. */
	label: string
	/** The tooltip, which is where the double-click gesture is written down. */
	title: string
	/**
	 * Measure the region and its limits. Called when a gesture starts and on every arrow-key
	 * press, never per frame: the DOM is the answer to "how tall is this now", and it changes
	 * with the rows around it.
	 */
	measure: () => PaneMeasurement | null
}

export interface PaneResize {
	/** The size the user dragged to, or `null` for the stylesheet's own. */
	size: number | null
	/** For a surface whose rows change the size without a drag (the composer's queue). */
	setSize: Dispatch<SetStateAction<number | null>>
	limits: ResizeLimits | null
	setLimits: Dispatch<SetStateAction<ResizeLimits | null>>
	/** True while the pointer is down and has travelled, which is when the drag is real. */
	resizing: boolean
	/** Spread onto the line element: the whole gesture and its accessibility contract. */
	separatorProps: {
		role: 'separator'
		'aria-orientation': 'horizontal' | 'vertical'
		'aria-label': string
		'aria-valuenow': number | undefined
		'aria-valuemin': number | undefined
		'aria-valuemax': number | undefined
		tabIndex: 0
		title: string
		onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
		onPointerMove: (event: PointerEvent<HTMLDivElement>) => void
		onPointerUp: (event: PointerEvent<HTMLDivElement>) => void
		onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void
		onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
	}
}

/** The gesture in flight: a drag is measured from where it started, not from the last frame. */
interface Drag {
	pointerId: number
	/** The pointer's coordinate along the axis at `pointerdown`. */
	startCoordinate: number
	startSize: number
	limits: ResizeLimits
	/** Whether the pointer actually travelled, which is what makes it a drag. */
	moved: boolean
}

const ORIENTATION: Record<ResizeAxis, 'horizontal' | 'vertical'> = {
	row: 'horizontal',
	column: 'vertical',
}

/**
 * One draggable seam, for every surface that has one.
 *
 * The composer's top edge was the first, and it is the shape all of them take: the region is
 * pinned to one edge of its shell, a pointer drag moves it, a click that is not a drag either
 * starts the double-click clock or resets the region to the stylesheet's size, and the arrow
 * keys nudge it. Extracting it was the point of moving the terminal into the file explorer —
 * three seams and a prompt band are four copies of the same seventy lines otherwise.
 *
 * The geometry itself stays in `resize.ts`: this owns the state and the events, the caller
 * says how to measure and where the ends are, because only it knows what the give-way part is.
 */
export function usePaneResize({ axis, anchor, label, title, measure }: PaneResizeOptions): PaneResize {
	const [size, setSize] = useState<number | null>(null)
	const [limits, setLimits] = useState<ResizeLimits | null>(null)
	const [resizing, setResizing] = useState(false)
	const dragRef = useRef<Drag | null>(null)
	/** When the last drag-free click on the line ended, for the double-click reset. */
	const lastClickRef = useRef(0)

	const coordinateOf = useCallback(
		(event: PointerEvent<HTMLDivElement>) => (axis === 'row' ? event.clientY : event.clientX),
		[axis],
	)

	/**
	 * The line's click, but not its drag: the pointer is captured so the gesture survives
	 * leaving the strip, and the default is prevented so a drag never takes the caret away
	 * from a prompt. Nothing moves until the pointer has actually travelled.
	 */
	const start = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return
		const measured = measure()
		if (!measured) return
		event.preventDefault()
		event.currentTarget.setPointerCapture(event.pointerId)
		dragRef.current = {
			pointerId: event.pointerId,
			startCoordinate: coordinateOf(event),
			startSize: measured.size,
			limits: measured.limits,
			moved: false,
		}
		setLimits(measured.limits)
	}

	const move = (event: PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current
		if (!drag || drag.pointerId !== event.pointerId) return
		const offset = pointerOffset(coordinateOf(event) - drag.startCoordinate, anchor)
		if (!drag.moved) {
			if (Math.abs(offset) < DRAG_THRESHOLD) return
			drag.moved = true
			setResizing(true)
		}
		setSize(clampSize(draggedSize(drag.startSize, offset), drag.limits))
	}

	/**
	 * Releasing decides what the gesture was: a drag keeps its size, a click either starts the
	 * double-click clock or — if the previous click is inside its window — resets the region to
	 * the size the stylesheet gives it.
	 */
	const end = (event: PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current
		if (!drag || drag.pointerId !== event.pointerId) return
		dragRef.current = null
		setResizing(false)
		if (event.currentTarget.hasPointerCapture(event.pointerId)) {
			event.currentTarget.releasePointerCapture(event.pointerId)
		}
		if (drag.moved) return
		const now = Date.now()
		if (isResetGesture(lastClickRef.current, now)) {
			lastClickRef.current = 0
			setSize(null)
			setLimits(null)
			return
		}
		lastClickRef.current = now
	}

	/** Arrow keys are the gesture a keyboard has; `resize.ts` says which key grows and which shrinks. */
	const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const offset = arrowOffset(axis, anchor, event.key)
		if (offset === null) return
		event.preventDefault()
		const measured = measure()
		if (!measured) return
		setLimits(measured.limits)
		setSize(clampSize((size ?? measured.size) + offset, measured.limits))
	}

	return {
		size,
		setSize,
		limits,
		setLimits,
		resizing,
		separatorProps: {
			role: 'separator',
			'aria-orientation': ORIENTATION[axis],
			'aria-label': label,
			'aria-valuenow': size ?? undefined,
			'aria-valuemin': size !== null && limits ? limits.min : undefined,
			'aria-valuemax': size !== null && limits ? limits.max : undefined,
			tabIndex: 0,
			title,
			onPointerDown: start,
			onPointerMove: move,
			onPointerUp: end,
			onPointerCancel: end,
			onKeyDown: keyDown,
		},
	}
}
