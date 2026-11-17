import { describe, expect, it } from 'vitest'
import { pwd } from './pwd'
import { testContext } from './testing-context'

const tree = { '/home/user/Documents/a.md': 'hello\n' }

describe('pwd', () => {
	it('prints the working directory the context was given', async () => {
		const ctx = testContext(tree, { cwd: '/home/user/Documents' })
		expect(await pwd.run(['pwd'], ctx)).toEqual({ text: '/home/user/Documents', status: 0 })
	})

	it('refuses arguments with a usage line', async () => {
		const ctx = testContext(tree)
		expect(await pwd.run(['pwd', '-P'], ctx)).toEqual({
			text: `pwd: takes no arguments\nusage: pwd`,
			status: 2,
		})
	})
})
