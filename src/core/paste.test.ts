import { describe, expect, it } from 'vitest'
import { PASTE_TO_FILE_CHARS, attachmentRefusal, isPaste, pasteTitle, pasteTooLarge, shouldFilePaste } from './paste'
import type { ModelRef } from './types'

const model: ModelRef = { providerId: 'local', modelId: 'qwen' }

describe('shouldFilePaste', () => {
	it('files a paste at the threshold and above', () => {
		expect(shouldFilePaste('x'.repeat(PASTE_TO_FILE_CHARS))).toBe(true)
		expect(shouldFilePaste('x'.repeat(PASTE_TO_FILE_CHARS + 1))).toBe(true)
	})

	it('leaves a paragraph in the prompt', () => {
		expect(shouldFilePaste('x'.repeat(PASTE_TO_FILE_CHARS - 1))).toBe(false)
	})

	it('counts the trimmed text, so padding cannot fake a large paste', () => {
		expect(shouldFilePaste(`${' '.repeat(PASTE_TO_FILE_CHARS)}\n\n`)).toBe(false)
	})
})

describe('pasteTitle', () => {
	it('takes the first line that has words', () => {
		expect(pasteTitle('\n\n  Log of the incident  \nsecond line')).toBe('Log of the incident')
	})

	it('strips the markdown markers a pasted heading or quote carries', () => {
		expect(pasteTitle('## Error log')).toBe('Error log')
		expect(pasteTitle('> quoted opening')).toBe('quoted opening')
		expect(pasteTitle('- a list item')).toBe('a list item')
	})

	it('clips a long first line at a word boundary', () => {
		const title = pasteTitle(`${'word '.repeat(40)}end`)
		expect(title.endsWith('…')).toBe(true)
		expect(title.length).toBeLessThanOrEqual(61)
		expect(title).not.toContain('  ')
	})

	it('falls back to a name when there is nothing to name it by', () => {
		expect(pasteTitle('   \n\n  ')).toBe('Pasted text')
		expect(pasteTitle('###')).toBe('Pasted text')
	})
})

describe('attachmentRefusal', () => {
	it('lets a paste through when a model and the shell are there', () => {
		expect(attachmentRefusal({ model, providerFound: true, shell: true }, 'paste')).toBeNull()
	})

	it('names the missing model, in the words of what the user was doing', () => {
		expect(attachmentRefusal({ model: null, providerFound: false, shell: true }, 'page')?.text).toContain(
			'before adding a page',
		)
		expect(attachmentRefusal({ model: null, providerFound: false, shell: true }, 'paste')?.text).toContain(
			'before pasting a large text',
		)
	})

	it('links the section that fixes it, and only that word', () => {
		const refusal = attachmentRefusal({ model: null, providerFound: false, shell: true }, 'page')
		// The sentence still reads whole, and the one word that names a place is the link.
		expect(refusal?.text).toBe('Add a provider in Settings before adding a page.')
		expect(refusal?.parts.filter((part) => part.kind === 'link')).toEqual([
			{ kind: 'link', text: 'Settings', section: 'providers', title: 'Manage model providers' },
		])
	})

	it('reports a provider that was removed, with no link to follow', () => {
		const refusal = attachmentRefusal({ model, providerFound: false, shell: true }, 'paste')
		expect(refusal?.text).toContain('provider was removed')
		// The fix is the composer's own model picker, which is behind this row.
		expect(refusal?.parts.some((part) => part.kind === 'link')).toBe(false)
	})

	it('refuses when the shell is off, because a file would be unreadable', () => {
		const refusal = attachmentRefusal({ model, providerFound: true, shell: false }, 'page')
		expect(refusal?.text).toContain('turned off')
		expect(refusal?.parts.find((part) => part.kind === 'link')).toMatchObject({ section: 'tools' })
		// A paste is not refused: it stays inline, and the sentence says so.
		expect(attachmentRefusal({ model, providerFound: true, shell: false }, 'paste')?.text).toContain(
			'stays in the prompt',
		)
	})

	it('names the agent when an agent’s own tool list is why the shell is missing', () => {
		// "Enable the shell" would be wrong advice here: it is already on, and this agent cannot use it.
		// Nor is there a link: the agent is changed in the composer, and Settings → Agents holds the
		// files rather than the choice.
		const refusal = attachmentRefusal(
			{ model, providerFound: true, shell: false, agent: 'Secure page scraper' },
			'page',
		)
		expect(refusal?.text).toContain('Secure page scraper')
		expect(refusal?.text).toContain('Pick another agent')
		expect(refusal?.text).not.toContain('Settings → Tools')
		expect(refusal?.parts.some((part) => part.kind === 'link')).toBe(false)
	})
})

describe('pasteTooLarge', () => {
	it('accepts a file the filesystem can hold', () => {
		expect(pasteTooLarge(2_000, 2_000_000)).toBeNull()
	})

	it('explains a paste over the ceiling, in characters', () => {
		const message = pasteTooLarge(3_000_000, 2_000_000)
		expect(message).toContain('3,000,000 characters')
		expect(message).toContain('2,000,000')
	})
})

describe('isPaste', () => {
	it('treats an absent kind as a page', () => {
		expect(isPaste({})).toBe(false)
		expect(isPaste({ kind: 'page' })).toBe(false)
		expect(isPaste({ kind: 'paste' })).toBe(true)
	})
})
