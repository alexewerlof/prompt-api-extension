import { describe, expect, it } from 'vitest'
import { date } from './date'
import { testContext } from './testing-context'

describe('date', () => {
	it('reports the local instant, the zone and the weekday', async () => {
		const result = await date.run(['date'], testContext({}))
		expect(result.status).toBe(0)
		const [local] = result.text.split('\n')
		expect(local).toBe('local  2026-11-17T14:05:31+01:00  Europe/Amsterdam  (Tuesday, DST inactive)')
	})

	it('reports the UTC instant, the epoch and the ISO week', async () => {
		const [utc] = (await date.run(['date'], testContext({}))).text.split('\n').slice(1, 2)
		expect(utc).toBe('utc    2026-11-17T13:05:31.123Z  epoch 1794920731  ISO week 2026-W47')
	})

	it("spells the same instant the way the user's locale reads it", async () => {
		const human = (await date.run(['date'], testContext({}))).text.split('\n')[2] ?? ''
		expect(human.startsWith('user   Tuesday')).toBe(true)
		expect(human).toContain('2026')
	})

	it('prints only the machine instant with -u', async () => {
		const result = await date.run(['date', '-u'], testContext({}))
		expect(result.text).toBe('utc    2026-11-17T13:05:31.123Z\nepoch  1794920731')
	})

	it('follows the zone in the environment, not the machine', async () => {
		const ctx = testContext({}, { env: { TZ: 'Asia/Tokyo', LANG: 'ja-JP' } })
		expect((await date.run(['date'], ctx)).text.split('\n')[0]).toContain('2026-11-17T22:05:31+09:00')
	})

	it('falls back to local time when the environment names a zone that does not exist', async () => {
		const ctx = testContext({}, { env: { TZ: 'Not/AZone' } })
		const result = await date.run(['date'], ctx)
		expect(result.status).toBe(0)
		expect(result.text).toContain('2026-11-17T13:05:31.123Z')
	})

	it('refuses a format string with the usage line', async () => {
		const result = await date.run(['date', '+%Y'], testContext({}))
		expect(result.status).toBe(2)
		expect(result.text).toContain('usage: date [-u]')
	})
})
