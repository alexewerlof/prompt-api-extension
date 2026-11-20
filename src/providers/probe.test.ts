import { afterEach, describe, expect, it, vi } from 'vitest'
import { ensureProviderReachable, probeProvider } from './probe'
import { AppError } from './errors'

/** A provider entry as the settings store holds it: the probe only reads `baseURL`. */
function provider(baseURL: string) {
	return { id: 'test', label: 'Test', baseURL, apiKey: 'secret-token', models: ['m'] }
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** Answer every probe with one canned response and hand back the calls it saw. */
function stubFetch(answer: () => Promise<Response>) {
	const fetch = vi.fn(answer)
	vi.stubGlobal('fetch', fetch)
	return fetch
}

afterEach(() => {
	vi.unstubAllGlobals()
	delete (globalThis as { chrome?: unknown }).chrome
})

/** A browser that holds no grant, which is what a fresh profile looks like now. */
function stubChromeWithoutGrant() {
	;(globalThis as { chrome?: unknown }).chrome = {
		runtime: { id: 'test-extension' },
		permissions: { contains: () => Promise.resolve(false), request: () => Promise.resolve(false) },
	}
}

describe('probeProvider', () => {
	it('sends no credential and no provider header', async () => {
		const fetch = stubFetch(async () => json({ data: [{ id: 'm' }] }))
		await probeProvider('http://llm.example.com:8080/v1')

		expect(fetch).toHaveBeenCalledTimes(1)
		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe('http://llm.example.com:8080/v1/models')
		const headers = init.headers as Record<string, string>
		expect(Object.keys(headers).map((key) => key.toLowerCase())).toEqual(['accept'])
		expect(init.credentials).toBe('omit')
		expect(init.redirect).toBe('manual')
	})

	it('reports a refused connection as unreachable', async () => {
		stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
		await expect(probeProvider('http://192.168.1.10:8080/v1')).resolves.toBe('unreachable')
	})

	it('accepts a key-protected server answering JSON as reachable', async () => {
		// llama.cpp's ordinary answer when it wants a key. A router's login page cannot do this.
		stubFetch(async () => json({ error: 'Invalid API key' }, 401))
		await expect(probeProvider('http://llm.example.com:8080/v1')).resolves.toBe('reachable')
	})

	it('accepts an unauthenticated model list as reachable', async () => {
		stubFetch(async () => json({ data: [{ id: 'gemma' }] }))
		await expect(probeProvider('http://llm.example.com:8080/v1')).resolves.toBe('reachable')
	})

	it('treats a login page as something other than the server', async () => {
		// The case a bare reachability check gets wrong: something answered, and it is not ours.
		stubFetch(
			async () =>
				new Response('<html><title>Sign in</title></html>', {
					status: 200,
					headers: { 'content-type': 'text/html; charset=utf-8' },
				}),
		)
		await expect(probeProvider('http://192.168.1.10:8080/v1')).resolves.toBe('not-server')
	})

	it('treats a captive-portal redirect as something other than the server', async () => {
		stubFetch(async () => new Response(null, { status: 302, headers: { location: '/login' } }))
		await expect(probeProvider('http://192.168.1.10:8080/v1')).resolves.toBe('not-server')
	})

	it('treats JSON that is not a model list as something other than the server', async () => {
		stubFetch(async () => json({ status: 'ok' }))
		await expect(probeProvider('http://192.168.1.10:8080/v1')).resolves.toBe('not-server')
	})

	it('rethrows a Stop instead of reporting it as an unreachable server', async () => {
		const controller = new AbortController()
		stubFetch(() => Promise.reject(new DOMException('stopped', 'AbortError')))
		controller.abort()
		await expect(probeProvider('http://llm.example.com:8080/v1', { signal: controller.signal })).rejects.toThrow(
			/stopped/,
		)
	})
})

describe('ensureProviderReachable', () => {
	it('refuses a host the extension has no permission for, and asks for nothing', async () => {
		stubChromeWithoutGrant()
		const fetch = stubFetch(async () => json({ data: [] }))

		await expect(ensureProviderReachable(provider('https://llm.example.com/v1'))).rejects.toMatchObject({
			kind: 'permission',
		})
		expect(fetch).not.toHaveBeenCalled()
	})

	it('does not probe an encrypted endpoint, which protects the key by itself', async () => {
		const fetch = stubFetch(async () => json({ data: [] }))
		await expect(ensureProviderReachable(provider('https://llm.example.com/v1'))).resolves.toBeUndefined()
		expect(fetch).not.toHaveBeenCalled()
	})

	it('does not probe loopback, which never leaves the machine', async () => {
		const fetch = stubFetch(async () => json({ data: [] }))
		await expect(ensureProviderReachable(provider('http://localhost:9931/v1'))).resolves.toBeUndefined()
		expect(fetch).not.toHaveBeenCalled()
	})

	it('refuses a plain-HTTP remote that does not answer, and says the key stayed here', async () => {
		stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))

		const failure = await ensureProviderReachable(provider('http://192.168.1.10:8080/v1')).catch(
			(error: unknown) => error,
		)
		expect(failure).toBeInstanceOf(AppError)
		expect(failure).toMatchObject({ kind: 'network' })
		expect((failure as AppError).message).toContain('192.168.1.10:8080')
		expect((failure as AppError).message).toContain('not sent')
	})

	it('refuses a plain-HTTP remote that answers as something else', async () => {
		stubFetch(async () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }))

		await expect(ensureProviderReachable(provider('http://192.168.1.10:8080/v1'))).rejects.toMatchObject({
			kind: 'network',
			message: expect.stringContaining('does not look like a model server'),
		})
	})

	it('lets a reachable plain-HTTP remote through, which is the VPN-connected case', async () => {
		stubFetch(async () => json({ error: 'unauthorized' }, 401))
		await expect(ensureProviderReachable(provider('http://192.168.1.10:8080/v1'))).resolves.toBeUndefined()
	})
})
