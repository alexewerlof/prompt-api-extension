import { describe, expect, it } from 'vitest'
import { uname } from './uname'
import { testContext } from './testing-context'

const run = (line: string) => uname.run(line.split(' '), testContext({}))

describe('uname', () => {
	it('prints the system name when given no flags, as GNU does', async () => {
		expect(await run('uname')).toEqual({ text: 'Local Browser AI', status: 0 })
	})

	it('prints the app version for -r', async () => {
		expect((await run('uname -r')).text).toBe('3.0.0')
	})

	it('prints the platform for -m', async () => {
		expect((await run('uname -m')).text).toBe('Linux')
	})

	it('prints all three for -a', async () => {
		expect((await run('uname -a')).text).toBe('Local Browser AI 3.0.0 Linux')
	})

	it('reads clustered flags in the caller’s order of fields', async () => {
		expect((await run('uname -mr')).text).toBe('3.0.0 Linux')
	})

	it('refuses a field it cannot see, rather than inventing one', async () => {
		const result = await run('uname -n')
		expect(result.status).toBe(2)
		expect(result.text).toBe(`uname: invalid option -- 'n'\nusage: uname [-a] [-s] [-r] [-m]`)
	})
})
