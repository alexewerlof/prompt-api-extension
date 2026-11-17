import { describe, expect, it } from 'vitest'
import { whoami } from './whoami'
import { testContext } from './testing-context'

describe('whoami', () => {
	it('prints the one account the shell runs as', async () => {
		expect(await whoami.run(['whoami'], testContext({}))).toEqual({ text: 'lm', status: 0 })
	})

	it('follows the environment, so a test can run it as someone else', async () => {
		const ctx = testContext({}, { env: { USER: 'user' } })
		expect((await whoami.run(['whoami'], ctx)).text).toBe('user')
	})

	it('refuses arguments with a usage line', async () => {
		expect(await whoami.run(['whoami', '-u'], testContext({}))).toEqual({
			text: `whoami: takes no arguments\nusage: whoami`,
			status: 2,
		})
	})
})
