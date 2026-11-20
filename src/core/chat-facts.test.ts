import { describe, expect, it } from 'vitest'
import { describeChatFacts, describeChatFactsTitle, type ChatFootprint } from './chat-facts'

function footprint(overrides: Partial<ChatFootprint> = {}): ChatFootprint {
	return { messages: 8, pages: 0, pastes: 0, chars: 2048, ...overrides }
}

describe('describeChatFacts', () => {
	it('states the messages, the files and the size', () => {
		expect(describeChatFacts(footprint({ pages: 3, pastes: 1 }))).toBe('8 messages · 4 files · 2 KB')
	})

	it('leaves the files out when the chat holds none', () => {
		// The common case: a line spent on "0 files" would say nothing.
		expect(describeChatFacts(footprint())).toBe('8 messages · 2 KB')
	})

	it('counts a lone page as one file', () => {
		expect(describeChatFacts(footprint({ pages: 1, chars: 512 }))).toBe('8 messages · 1 file · 512 B')
	})

	it('uses the singular only for one', () => {
		expect(describeChatFacts(footprint({ messages: 1, pastes: 1, chars: 0 }))).toBe('1 message · 1 file · 0 B')
	})
})

describe('describeChatFactsTitle', () => {
	it('names what the bag of files is made of', () => {
		expect(describeChatFactsTitle(footprint({ pages: 3, pastes: 1 }))).toBe(
			'8 messages · 3 pages, 1 paste · 2 KB stored',
		)
	})

	it('names one kind when that is all there is', () => {
		expect(describeChatFactsTitle(footprint({ pastes: 2 }))).toBe('8 messages · 2 pastes · 2 KB stored')
	})

	it('says nothing about files when there are none', () => {
		expect(describeChatFactsTitle(footprint())).toBe('8 messages · 2 KB stored')
	})
})
