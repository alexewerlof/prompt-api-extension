/**
 * The maths behind a resize line, kept out of the components so both ends of a drag can be
 * tested without a browser: a component measures the DOM, this decides.
 *
 * One module serves every seam that can be dragged — the composer's top edge, the terminal's,
 * and the two between the file explorer's columns — because they are one question asked at
 * different angles:
 *
 * - a **region** has a size, and part of that size may give way down to a floor (the prompt
 *   inside the composer, the transcript inside the terminal);
 * - the region on the other side of the line is the **peer**, and it keeps a sliver on screen;
 * - two **columns** side by side instead share one span, so what one gains the other loses.
 *
 * The axis and the anchor say which way a pointer movement means "grow", so the gesture in
 * `use-pane-resize.ts` is written once for all four seams.
 */

/**
 * The least the peer keeps on screen when the region is dragged to its maximum. A constant
 * rather than a share of the panel: the point of the ceiling is that what is being read is
 * still there, and on a short panel a percentage would take that away.
 */
export const MIN_PEER_SIZE = 96

/** One press of an arrow key on the focused line. */
export const RESIZE_STEP = 16

/** A pointer that moves less than this is a click on the line, not a drag. */
export const DRAG_THRESHOLD = 2

/**
 * Two clicks on the line inside this window are the reset gesture. Timed here rather than
 * read off a `dblclick` event, because the pointer is captured and its default prevented on
 * `pointerdown` — which is what keeps a drag from taking the caret out of a prompt.
 */
export const DOUBLE_CLICK_MS = 350

/** Which way the line runs: a horizontal seam between rows, or a vertical one between columns. */
export type ResizeAxis = 'row' | 'column'

/** Which edge of the shell the region is pinned to: a drag toward that edge grows it. */
export type ResizeAnchor = 'start' | 'end'

/** Where a drag may stop, in pixels. */
export interface ResizeLimits {
	min: number
	max: number
}

/** What a component reads off the DOM when a gesture starts, for a region with a give-way part. */
export interface ResizeMeasurements {
	/** The region's size at the moment of measuring. */
	size: number
	/** The part of it that gives way: the prompt's box, the terminal's transcript. */
	giveWaySize: number
	/** That part's own minimum, which the region may not lose. */
	giveWayFloor: number
	/** The room on the other side of the line, which the ceiling shares with the sliver. */
	peerSize: number
}

/** Two columns sharing one span: what the region gains, the column beside it loses. */
export interface SpanMeasurements {
	/** The region's size now. */
	size: number
	/** The column beside it, which absorbs the change. */
	giveWaySize: number
	/** The region's own minimum. */
	sizeFloor: number
	/** The neighbour's minimum, which a drag may not pass. */
	giveWayFloor: number
}

/**
 * The size after a pointer moved `offset` toward the growing edge. The caller decides the
 * sign from the axis and the anchor, so this is the one line both directions share.
 */
export function draggedSize(startSize: number, offset: number): number {
	return startSize + offset
}

/**
 * Both ends of a drag for a region with a give-way part.
 *
 * The floor leaves everything in the region that is not the give-way part at its natural size
 * and the give-way part at its own minimum, so no control can be pushed out of the shell; the
 * ceiling keeps `MIN_PEER_SIZE` of the peer on screen whatever the shell's size.
 */
export function resizeLimits({ size, giveWaySize, giveWayFloor, peerSize }: ResizeMeasurements): ResizeLimits {
	const min = Math.max(0, size - giveWaySize + giveWayFloor)
	const max = Math.max(min, size + Math.max(0, peerSize) - MIN_PEER_SIZE)
	return { min, max }
}

/**
 * Both ends of a drag between two columns.
 *
 * The ceiling is where the neighbour would reach its own minimum; the floor is the region's
 * own, so neither column can be squeezed out of existence however hard the line is pulled.
 */
export function spanLimits({ size, giveWaySize, sizeFloor, giveWayFloor }: SpanMeasurements): ResizeLimits {
	return {
		min: Math.max(0, sizeFloor),
		max: Math.max(sizeFloor, size + giveWaySize - giveWayFloor),
	}
}

/** Keeps a size between the two ends, preferring the floor if they have crossed. */
export function clampSize(desired: number, { min, max }: ResizeLimits): number {
	if (max < min) return min
	return Math.min(Math.max(desired, min), max)
}

/**
 * The size a region takes when the rows above it change height. Anything that appears there —
 * a queued prompt, an error line — is paid for by the peer, because the region keeps the size
 * the user gave it. So it grows by exactly that much, and gives it back when the row goes away.
 *
 * `floor` is the size that leaves the give-way part at its own minimum, measured after the
 * change, and `ceiling` the most the shell can hold. The growth may pass the usual ceiling
 * (the peer's sliver): a row the user just opened should not be hidden behind the peer. It may
 * never eat the give-way part, and it may never spill out of the shell — when the two disagree,
 * the give-way part wins.
 */
export function sizeForChrome(size: number, chromeDelta: number, floor: number, ceiling: number): number {
	return Math.min(Math.max(size + chromeDelta, floor), Math.max(floor, ceiling))
}

/** Whether the click just ended is the second of a pair, i.e. the reset gesture. */
export function isResetGesture(previousClickAt: number, clickAt: number): boolean {
	return previousClickAt > 0 && clickAt - previousClickAt <= DOUBLE_CLICK_MS
}

/** The pointer travel that grows the region, given which edge it is pinned to. */
export function pointerOffset(travel: number, anchor: ResizeAnchor): number {
	return anchor === 'start' ? travel : -travel
}

/**
 * The offset one arrow-key press means on this line, or `null` for a key the line does not own.
 *
 * A region pinned to the bottom (the composer, the terminal) grows upward, so `ArrowUp` grows
 * it; one pinned to the left grows to the right. Saying it here rather than in each component
 * keeps the two directions from disagreeing with the pointer they mirror.
 */
export function arrowOffset(axis: ResizeAxis, anchor: ResizeAnchor, key: string): number | null {
	const grows: Record<ResizeAxis, Record<ResizeAnchor, string>> = {
		row: { start: 'ArrowDown', end: 'ArrowUp' },
		column: { start: 'ArrowRight', end: 'ArrowLeft' },
	}
	const shrinks: Record<ResizeAxis, Record<ResizeAnchor, string>> = {
		row: { start: 'ArrowUp', end: 'ArrowDown' },
		column: { start: 'ArrowLeft', end: 'ArrowRight' },
	}
	if (key === grows[axis][anchor]) return RESIZE_STEP
	if (key === shrinks[axis][anchor]) return -RESIZE_STEP
	return null
}
