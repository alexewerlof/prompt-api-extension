// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import { bootStatusStore } from '../state/bootstrap'

/**
 * The three boot states, as the panel paints them.
 *
 * A branch nothing renders is a branch that breaks quietly: the failed view returns before any
 * of the panel's own regions exist, so a missing import there would leave a blank document with
 * no error the user could see. These two tests are the only place that view is drawn.
 */

afterEach(() => {
	bootStatusStore.set({ state: 'loading' })
})

describe('App before the boot finishes', () => {
	it('turns the dots while the boot is still running', () => {
		bootStatusStore.set({ state: 'loading' })

		const { container } = render(<App />)

		expect(container.querySelector('.boot')).not.toBeNull()
		expect(container.querySelector('.app')).toBeNull()
	})

	it('says why the panel could not start, and offers a reload', () => {
		bootStatusStore.set({ state: 'failed', message: 'The stored settings could not be read.' })

		const { container } = render(<App />)

		// The reason is the point: a spinner over a broken boot hides the one thing worth reading.
		expect(container.textContent).toContain('The panel could not start.')
		expect(container.textContent).toContain('The stored settings could not be read.')
		expect([...container.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Reload'])
		expect(container.querySelector('.app')).toBeNull()
	})
})
