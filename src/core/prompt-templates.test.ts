import { describe, expect, it } from 'vitest'
import { builtInPromptTemplates, shippedTemplate, templateDrifted } from './settings'
import type { PromptTemplate } from './types'

const shipped = builtInPromptTemplates[0] as PromptTemplate

describe('templateDrifted', () => {
	it('is false for the copy this build ships', () => {
		expect(templateDrifted({ ...shipped })).toBe(false)
	})

	it('is true when the prompt differs', () => {
		expect(templateDrifted({ ...shipped, prompt: `${shipped.prompt} Also be brief.` })).toBe(true)
	})

	it('is true when the name or the description differs, not only the prompt', () => {
		expect(templateDrifted({ ...shipped, name: 'Renamed' })).toBe(true)
		expect(templateDrifted({ ...shipped, description: 'Something else' })).toBe(true)
	})

	it('treats a missing description as an empty one, not as drift on its own', () => {
		// `undefined` and `''` are the same absence; the comparison normalises both.
		const withoutDescription = { ...shipped, description: undefined }
		const shippedHasOne = Boolean(shipped.description)
		expect(templateDrifted(withoutDescription)).toBe(shippedHasOne)
	})

	it('never reports drift on a template the build does not ship', () => {
		expect(templateDrifted({ id: 'mine', name: 'Mine', prompt: 'anything' })).toBe(false)
	})
})

describe('shippedTemplate', () => {
	it('returns the packaged copy, so a Reset follows the extension rather than the store', () => {
		const copy = shippedTemplate(shipped.id)
		expect(copy).toEqual(shipped)
		// A fresh object: a caller editing it must not reach into the shipped list.
		expect(copy).not.toBe(shipped)
	})

	it('has nothing to return for a user template', () => {
		expect(shippedTemplate('mine')).toBeUndefined()
	})
})
