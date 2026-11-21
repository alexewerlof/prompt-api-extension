import { describe, expect, it } from 'vitest'
import {
	BADGE_CAPTURE,
	BADGE_ELSEWHERE,
	BADGE_LIVE,
	BADGE_MISSING,
	BADGE_UNREADABLE,
	badgeFor,
	badgeState,
} from './badge'

describe('badgeState', () => {
	it('marks a page it cannot read, whatever the other two facts say', () => {
		// A browser page, an extension page, a PDF viewer: nothing may be read there, so neither
		// channel applies — and the state does not depend on facts that cannot exist there.
		for (const live of [false, true]) {
			for (const member of [false, true]) {
				expect(badgeState({ readable: false, live, member })).toBe('unreadable')
			}
		}
	})

	it('puts the script in the colour and the chat in the symbol', () => {
		// The two facts are independent, which is the whole point of the redesign: a page can
		// answer while the chat holds an older document, and a page can be in the chat while its
		// tab has navigated away.
		expect(badgeState({ readable: true, live: true, member: true })).toBe('live')
		expect(badgeState({ readable: true, live: true, member: false })).toBe('elsewhere')
		expect(badgeState({ readable: true, live: false, member: true })).toBe('capture')
		expect(badgeState({ readable: true, live: false, member: false })).toBe('missing')
	})

	it('never claims membership on a page the chat does not hold', () => {
		// The report that started this: a tick on a page that was not in the chat.
		for (const live of [false, true]) {
			expect(badgeFor(badgeState({ readable: true, live, member: false })).text).toBe('+')
		}
	})

	it('never claims a read is free on a page that does not answer', () => {
		for (const member of [false, true]) {
			const spec = badgeFor(badgeState({ readable: true, live: false, member }))
			expect(spec.color).toBe(BADGE_MISSING.color)
		}
	})
})

describe('badgeFor', () => {
	it('gives each state its own spec', () => {
		expect(badgeFor('live')).toBe(BADGE_LIVE)
		expect(badgeFor('elsewhere')).toBe(BADGE_ELSEWHERE)
		expect(badgeFor('capture')).toBe(BADGE_CAPTURE)
		expect(badgeFor('missing')).toBe(BADGE_MISSING)
		expect(badgeFor('unreadable')).toBe(BADGE_UNREADABLE)
	})

	it('uses a short text, because Chrome fits about four characters', () => {
		for (const spec of [BADGE_LIVE, BADGE_ELSEWHERE, BADGE_CAPTURE, BADGE_MISSING, BADGE_UNREADABLE]) {
			expect(spec.text.length).toBeLessThanOrEqual(2)
		}
	})

	it('disables the button exactly where there is nothing to add, and nowhere else', () => {
		// A glyph could say "nothing here" too, but the button would still look pressable, and a
		// control that invites a click it will not receive is worse than one that looks off.
		// The other direction matters as much: a tab must be re-enabled, because `disable` is per
		// tab and does not undo itself when the user navigates somewhere readable.
		expect(BADGE_UNREADABLE.disabled).toBe(true)
		for (const spec of [BADGE_LIVE, BADGE_ELSEWHERE, BADGE_CAPTURE, BADGE_MISSING]) {
			expect(spec.disabled).toBe(false)
		}
	})

	it('carries no glyph on the disabled state, because every glyph means there is a page', () => {
		expect(BADGE_UNREADABLE.text).toBe('')
	})

	it('still explains itself in the tooltip', () => {
		// A dimmed icon that says nothing is a puzzle; the tooltip is where "why" fits.
		expect(BADGE_UNREADABLE.title).toMatch(/cannot read this page/i)
	})

	it('uses only the two symbols and the empty state', () => {
		// Two channels means two vocabularies; a third glyph would make the symbol ambiguous again.
		const texts = [BADGE_LIVE, BADGE_ELSEWHERE, BADGE_CAPTURE, BADGE_MISSING].map((spec) => spec.text)
		expect(new Set(texts)).toEqual(new Set(['✓', '+']))
	})

	it('says in every tooltip which of the two facts it is stating', () => {
		// The tooltip is the only place the detail fits, so each one names both the script and the
		// chat rather than leaving a reader to infer the other half.
		expect(BADGE_LIVE.title).toMatch(/in this chat/i)
		expect(BADGE_LIVE.title).toMatch(/connected/i)
		expect(BADGE_ELSEWHERE.title).toMatch(/not in this chat/i)
		expect(BADGE_ELSEWHERE.title).toMatch(/connected/i)
		expect(BADGE_CAPTURE.title).toMatch(/in this chat/i)
		expect(BADGE_CAPTURE.title).toMatch(/not connected/i)
		expect(BADGE_MISSING.title).toMatch(/add/i)
	})
})
