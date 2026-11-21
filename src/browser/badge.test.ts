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

	it('draws the unreadable state as a grey dash, not as an empty badge', () => {
		// An empty badge is indistinguishable from "not painted yet", so the one tab the extension
		// can never read looked like one it had not got round to. The dash is also neither symbol,
		// so it cannot be read as an add or as a tick.
		expect(BADGE_UNREADABLE.text).toBe('–')
		expect([BADGE_LIVE.text, BADGE_ELSEWHERE.text]).not.toContain(BADGE_UNREADABLE.text)
		// Grey, so it is not one of the two script colours either.
		expect(BADGE_UNREADABLE.color).not.toBe(BADGE_LIVE.color)
		expect(BADGE_UNREADABLE.color).not.toBe(BADGE_MISSING.color)
	})

	it('still explains itself in the tooltip', () => {
		// The glyph says "nothing here"; only the tooltip can say why.
		expect(BADGE_UNREADABLE.title).toMatch(/cannot read this page/i)
	})

	it('uses only the two symbols and the dash', () => {
		// Two channels means two vocabularies; a third symbol would make the glyph ambiguous again.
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
