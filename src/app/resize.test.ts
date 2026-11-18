import { describe, expect, it } from 'vitest'
import {
	DOUBLE_CLICK_MS,
	DRAG_THRESHOLD,
	MIN_PEER_SIZE,
	RESIZE_STEP,
	arrowOffset,
	clampSize,
	draggedSize,
	isResetGesture,
	pointerOffset,
	resizeLimits,
	sizeForChrome,
	spanLimits,
} from './resize'

describe('draggedSize', () => {
	it('grows by the offset', () => {
		expect(draggedSize(200, 120)).toBe(320)
	})

	it('shrinks by a negative offset', () => {
		expect(draggedSize(200, -80)).toBe(120)
	})

	it('holds still when the pointer does not move', () => {
		expect(draggedSize(200, 0)).toBe(200)
	})
})

describe('resizeLimits', () => {
	it('keeps the floor at one give-way line above the fixed chrome', () => {
		// The textarea is 160px of a 320px composer, so 160px is chrome the prompt cannot eat.
		const { min } = resizeLimits({
			size: 320,
			giveWaySize: 160,
			giveWayFloor: 40,
			peerSize: 600,
		})
		expect(min).toBe(200)
	})

	it('raises the floor as rows appear above the give-way part', () => {
		// A queued prompt and the page list make the chrome taller, so the floor rises with it.
		const { min } = resizeLimits({
			size: 380,
			giveWaySize: 160,
			giveWayFloor: 40,
			peerSize: 600,
		})
		expect(min).toBe(260)
	})

	it('keeps a sliver of the peer at the ceiling', () => {
		const { max } = resizeLimits({
			size: 320,
			giveWaySize: 160,
			giveWayFloor: 40,
			peerSize: 600,
		})
		expect(max).toBe(320 + 600 - MIN_PEER_SIZE)
	})

	it('never puts the ceiling below the floor', () => {
		// A give-way part with less than the sliver's worth of room: the peer can contribute
		// nothing, so the floor is the answer rather than a negative range.
		const { min, max } = resizeLimits({
			size: 320,
			giveWaySize: 60,
			giveWayFloor: 40,
			peerSize: 6,
		})
		expect(min).toBe(300)
		expect(max).toBe(min)
	})

	it('treats a negative peer as no room on the other side', () => {
		const { max } = resizeLimits({
			size: 400,
			giveWaySize: 160,
			giveWayFloor: 40,
			peerSize: -50,
		})
		expect(max).toBe(400 - MIN_PEER_SIZE)
	})
})

describe('spanLimits', () => {
	// A 240px tree beside a 600px listing, neither allowed under its own minimum.
	const span = { size: 240, giveWaySize: 600, sizeFloor: 160, giveWayFloor: 200 }

	it('stops where the neighbour would reach its own minimum', () => {
		expect(spanLimits(span).max).toBe(240 + 600 - 200)
	})

	it('never squeezes the region past its own floor', () => {
		expect(spanLimits(span).min).toBe(160)
	})

	it('takes the floor over a crossed range', () => {
		// The neighbour is already under its minimum, so there is nothing to give.
		const crossed = spanLimits({ size: 100, giveWaySize: 120, sizeFloor: 160, giveWayFloor: 200 })
		expect(crossed.min).toBe(160)
		expect(crossed.max).toBe(160)
	})
})

describe('clampSize', () => {
	const limits = { min: 200, max: 700 }

	it('leaves a size inside the range alone', () => {
		expect(clampSize(400, limits)).toBe(400)
	})

	it('stops at the floor', () => {
		expect(clampSize(40, limits)).toBe(200)
	})

	it('stops at the ceiling', () => {
		expect(clampSize(2000, limits)).toBe(700)
	})

	it('prefers the floor when the ends have crossed', () => {
		expect(clampSize(500, { min: 300, max: 200 })).toBe(300)
	})
})

describe('sizeForChrome', () => {
	it('grows by what appeared above, so the give-way part keeps its room', () => {
		// The page list opens on a composer of 240px and the band grows by 50px.
		expect(sizeForChrome(240, 50, 200, 900)).toBe(290)
	})

	it('gives the room back when the row goes away', () => {
		expect(sizeForChrome(290, -50, 200, 900)).toBe(240)
	})

	it('may pass the peer sliver: a row the user opened is not hidden behind the chat', () => {
		// The composer's own ceiling was 270px; the opened band still gets its 50px.
		expect(sizeForChrome(240, 50, 200, 400)).toBe(290)
	})

	it('never shrinks the give-way part past its own minimum', () => {
		// The row above disappeared while the composer was already at the floor.
		expect(sizeForChrome(200, -50, 200, 900)).toBe(200)
	})

	it('stops at the shell, so the region never spills out of it', () => {
		// A short panel: only 20px of growth is left before the composer leaves the shell.
		expect(sizeForChrome(240, 50, 200, 260)).toBe(260)
	})

	it('prefers the give-way part over the shell when the two disagree', () => {
		expect(sizeForChrome(240, -50, 300, 260)).toBe(300)
	})
})

describe('pointerOffset', () => {
	it('takes the travel as it is for a region pinned to the start', () => {
		expect(pointerOffset(30, 'start')).toBe(30)
	})

	it('reverses it for a region pinned to the end, so up and left grow', () => {
		expect(pointerOffset(-30, 'end')).toBe(30)
	})
})

describe('arrowOffset', () => {
	it('grows a bottom-pinned row upward', () => {
		expect(arrowOffset('row', 'end', 'ArrowUp')).toBe(RESIZE_STEP)
		expect(arrowOffset('row', 'end', 'ArrowDown')).toBe(-RESIZE_STEP)
	})

	it('grows a top-pinned row downward', () => {
		expect(arrowOffset('row', 'start', 'ArrowDown')).toBe(RESIZE_STEP)
		expect(arrowOffset('row', 'start', 'ArrowUp')).toBe(-RESIZE_STEP)
	})

	it('grows a left-pinned column rightward', () => {
		expect(arrowOffset('column', 'start', 'ArrowRight')).toBe(RESIZE_STEP)
		expect(arrowOffset('column', 'start', 'ArrowLeft')).toBe(-RESIZE_STEP)
	})

	it('grows a right-pinned column leftward', () => {
		expect(arrowOffset('column', 'end', 'ArrowLeft')).toBe(RESIZE_STEP)
		expect(arrowOffset('column', 'end', 'ArrowRight')).toBe(-RESIZE_STEP)
	})

	it('claims no other key', () => {
		expect(arrowOffset('row', 'end', 'PageUp')).toBeNull()
		expect(arrowOffset('column', 'start', 'ArrowUp')).toBeNull()
	})
})

describe('the constants', () => {
	it('leaves a usable sliver and a step that is smaller than an arrow-key jump', () => {
		expect(MIN_PEER_SIZE).toBeGreaterThanOrEqual(80)
		expect(RESIZE_STEP).toBeLessThan(MIN_PEER_SIZE)
		expect(DRAG_THRESHOLD).toBeGreaterThan(0)
	})
})

describe('isResetGesture', () => {
	it('is not a reset for the first click', () => {
		expect(isResetGesture(0, 1_000)).toBe(false)
	})

	it('is a reset for a click inside the window', () => {
		expect(isResetGesture(1_000, 1_000 + DOUBLE_CLICK_MS)).toBe(true)
	})

	it('is two separate clicks once the window has passed', () => {
		expect(isResetGesture(1_000, 1_000 + DOUBLE_CLICK_MS + 1)).toBe(false)
	})
})
