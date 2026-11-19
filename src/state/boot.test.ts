import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureInstallStamp, readBootStamps, recordSessionStart } from './boot'

/**
 * The two stamps are the only facts `/proc` cannot ask Chrome for, so the storage they use is
 * mocked: `environment: 'node'` has no `localStorage`, and a test that silently wrote nothing
 * would pass whatever the code did.
 */
const state = vi.hoisted(() => ({
	meta: new Map<string, unknown>(),
	session: new Map<string, unknown>(),
	version: '3.0.0',
}))

vi.mock('../platform/storage', () => {
	const memory = (map: Map<string, unknown>) => ({
		get: async <T>(key: string, fallback: T): Promise<T> => (map.has(key) ? (map.get(key) as T) : fallback),
		set: async (key: string, value: unknown): Promise<void> => void map.set(key, value),
		remove: async (key: string): Promise<void> => void map.delete(key),
		watch: () => () => {},
	})
	return {
		STORAGE_KEYS: { sessionStart: 'session-start.v1' },
		createSessionStore: () => memory(state.session),
	}
})

vi.mock('./db/kv', () => ({
	readMeta: async (key: string) => state.meta.get(key),
	writeMeta: async (key: string, value: unknown) => void state.meta.set(key, value),
	removeMeta: async (key: string) => void state.meta.delete(key),
}))

vi.mock('../platform/chrome', () => ({ getManifest: () => ({ name: 'Local Browser AI', version: state.version }) }))

beforeEach(() => {
	vi.useFakeTimers()
	state.meta.clear()
	state.session.clear()
	state.version = '3.0.0'
})

afterEach(() => {
	vi.useRealTimers()
})

describe('ensureInstallStamp', () => {
	it('stamps the build that is running now, once', async () => {
		vi.setSystemTime(1_000)
		expect(await ensureInstallStamp()).toEqual({ version: '3.0.0', at: 1_000 })

		// A second call, later, must not move the date: the build did not arrive again.
		vi.setSystemTime(5_000)
		expect((await ensureInstallStamp()).at).toBe(1_000)
	})

	it('re-stamps when the version changes, which is when a shipped file changed', async () => {
		vi.setSystemTime(1_000)
		await ensureInstallStamp()
		state.version = '3.1.0'
		vi.setSystemTime(9_000)
		expect(await ensureInstallStamp()).toEqual({ version: '3.1.0', at: 9_000 })
	})
})

describe('recordSessionStart', () => {
	it('keeps the first stamp, because the worker may wake long after the browser did', async () => {
		vi.setSystemTime(2_000)
		expect(await recordSessionStart()).toBe(2_000)
		vi.setSystemTime(3_000)
		expect(await recordSessionStart()).toBe(2_000)
	})

	it('is never written by a reader: only `runtime.onStartup` knows when the browser started', async () => {
		expect((await readBootStamps()).startedAt).toBe(0)
		await recordSessionStart()
		const stamps = await readBootStamps()
		expect(stamps.startedAt).toBeGreaterThan(0)
		// Reading did stamp the install, which is what a profile from before this file needs.
		expect(stamps.installedAt).toBeGreaterThan(0)
	})
})
