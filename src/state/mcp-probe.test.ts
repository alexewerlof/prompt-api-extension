import { afterEach, describe, expect, it, vi } from 'vitest'
import { ensureMcpServerReachable, probeMcpServer } from './mcp-probe'
import { AppError } from '../providers/errors'
import type { McpServerSettings } from '../core/types'

/** An enabled server with a header, so a leak would be visible in the stub's calls. */
function server(url: string): McpServerSettings {
	return {
		id: 'srv',
		label: 'Docs server',
		url,
		headers: { Authorization: 'Bearer mcp-token' },
		enabled: true,
		autoApprove: false,
		autoApproveTools: [],
		disabledTools: [],
		stripOrigin: false,
	}
}

/** A response with the headers this probe reads. */
function stubResponse(status: number, contentType?: string, headers: Record<string, string> = {}): Response {
	return new Response(null, {
		status,
		headers: { ...(contentType ? { 'content-type': contentType } : {}), ...headers },
	})
}

function stubFetch(answer: () => Promise<Response>) {
	const fetch = vi.fn(answer)
	vi.stubGlobal('fetch', fetch)
	return fetch
}

afterEach(() => {
	vi.unstubAllGlobals()
	delete (globalThis as { chrome?: unknown }).chrome
})

/** A browser that holds the grant, which is what a saved server has. */
function stubChrome(granted = true) {
	;(globalThis as { chrome?: unknown }).chrome = {
		runtime: { id: 'test-extension' },
		permissions: { contains: () => Promise.resolve(granted), request: () => Promise.resolve(granted) },
	}
}

describe('probeMcpServer', () => {
	it('sends the transport GET with no server header', async () => {
		const fetch = stubFetch(async () => stubResponse(200, 'text/event-stream'))
		await probeMcpServer('http://llm.example.com/mcp')

		expect(fetch).toHaveBeenCalledTimes(1)
		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe('http://llm.example.com/mcp')
		expect(init.method).toBe('GET')
		// No `Authorization` and nothing else from the server's own header set.
		expect(init.headers).toEqual({ Accept: 'text/event-stream' })
		expect(init.credentials).toBe('omit')
		expect(init.redirect).toBe('manual')
	})

	it('takes the notification stream as the answer the spec defines', async () => {
		stubFetch(async () => stubResponse(200, 'text/event-stream'))
		await expect(probeMcpServer('http://llm.example.com/mcp')).resolves.toBe('reachable')
	})

	it('takes 405 as reachable, because the spec names it for "no stream here"', async () => {
		stubFetch(async () => stubResponse(405))
		await expect(probeMcpServer('http://llm.example.com/mcp')).resolves.toBe('reachable')
	})

	it('takes a credential challenge as reachable', async () => {
		// Header values are ByteStrings, so the challenge is ASCII — as a real one is.
		stubFetch(async () =>
			stubResponse(401, 'application/json', {
				'www-authenticate':
					'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"',
			}),
		)
		await expect(probeMcpServer('http://llm.example.com/mcp')).resolves.toBe('reachable')
	})

	it('takes an origin-refusing 403 as reachable, which is what stripOrigin exists for', async () => {
		stubFetch(async () => stubResponse(403, 'application/json'))
		await expect(probeMcpServer('http://llm.example.com/mcp')).resolves.toBe('reachable')
	})

	it('takes any other JSON as reachable: a JSON-RPC error is still the server', async () => {
		stubFetch(async () => stubResponse(400, 'application/json'))
		await expect(probeMcpServer('http://llm.example.com/mcp')).resolves.toBe('reachable')
	})

	it('treats a login page as something other than the server', async () => {
		stubFetch(async () => stubResponse(200, 'text/html; charset=utf-8'))
		await expect(probeMcpServer('http://192.168.1.10/mcp')).resolves.toBe('not-server')
	})

	it('treats a bare 401 with no challenge as something other than the server', async () => {
		// A proxy or a router demanding credentials is not an MCP server: none of its answers
		// carry the transport's own shape.
		stubFetch(async () => stubResponse(401, 'text/plain'))
		await expect(probeMcpServer('http://192.168.1.10/mcp')).resolves.toBe('not-server')
	})

	it('treats a captive-portal redirect as something other than the server', async () => {
		stubFetch(async () => stubResponse(302, undefined, { location: '/login' }))
		await expect(probeMcpServer('http://192.168.1.10/mcp')).resolves.toBe('not-server')
	})

	it('reports a refused connection as unreachable', async () => {
		stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))
		await expect(probeMcpServer('http://192.168.1.10/mcp')).resolves.toBe('unreachable')
	})

	it('rethrows a Stop instead of reporting an unreachable server', async () => {
		const controller = new AbortController()
		stubFetch(() => Promise.reject(new DOMException('stopped', 'AbortError')))
		controller.abort()
		await expect(probeMcpServer('http://llm.example.com/mcp', { signal: controller.signal })).rejects.toThrow(
			/stopped/,
		)
	})
})

describe('ensureMcpServerReachable', () => {
	it('refuses a server without the host grant, and asks for nothing', async () => {
		stubChrome(false)
		const fetch = stubFetch(async () => stubResponse(200, 'text/event-stream'))

		await expect(ensureMcpServerReachable(server('https://mcp.example.com/mcp'))).rejects.toMatchObject({
			kind: 'permission',
		})
		expect(fetch).not.toHaveBeenCalled()
	})

	it('does not probe an encrypted endpoint', async () => {
		stubChrome()
		const fetch = stubFetch(async () => stubResponse(200, 'text/event-stream'))
		await expect(ensureMcpServerReachable(server('https://mcp.example.com/mcp'))).resolves.toBeUndefined()
		expect(fetch).not.toHaveBeenCalled()
	})

	it('does not probe loopback', async () => {
		stubChrome()
		const fetch = stubFetch(async () => stubResponse(200, 'text/event-stream'))
		await expect(ensureMcpServerReachable(server('http://127.0.0.1:9000/mcp'))).resolves.toBeUndefined()
		expect(fetch).not.toHaveBeenCalled()
	})

	it('reports a plain-HTTP server that does not answer, and says the headers stayed here', async () => {
		stubChrome()
		stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))

		const failure = await ensureMcpServerReachable(server('http://192.168.1.10/mcp')).catch(
			(error: unknown) => error,
		)
		expect(failure).toBeInstanceOf(AppError)
		expect(failure).toMatchObject({ kind: 'network' })
		expect((failure as AppError).message).toContain('192.168.1.10')
		expect((failure as AppError).message).toContain('headers were not sent')
	})

	it('refuses a plain-HTTP server that answers as something else', async () => {
		stubChrome()
		stubFetch(async () => stubResponse(200, 'text/html'))

		await expect(ensureMcpServerReachable(server('http://192.168.1.10/mcp'))).rejects.toMatchObject({
			kind: 'network',
			message: expect.stringContaining('does not look like an MCP server'),
		})
	})

	it('lets a server with the transport’s own shape through', async () => {
		stubChrome()
		stubFetch(async () => stubResponse(200, 'text/event-stream'))
		await expect(ensureMcpServerReachable(server('http://192.168.1.10/mcp'))).resolves.toBeUndefined()
	})
})
