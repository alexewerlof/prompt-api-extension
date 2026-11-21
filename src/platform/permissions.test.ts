import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	hasHostAccess,
	listGrantedOrigins,
	onHostAccessChanged,
	removeHostAccess,
	requestHostAccess,
	supportsOriginListing,
} from './permissions'

type Listener = () => void

type ChromeStub = {
	runtime: { id: string }
	permissions: {
		contains: (request: { origins: string[] }) => Promise<boolean>
		request: (request: { origins: string[] }) => Promise<boolean>
		getAll: () => Promise<{ origins?: string[] }>
		remove: (request: { origins: string[] }) => Promise<boolean>
		onAdded: { addListener: (listener: Listener) => void; removeListener: (listener: Listener) => void }
		onRemoved: { addListener: (listener: Listener) => void; removeListener: (listener: Listener) => void }
	}
}

function stubChrome(permissions: Partial<ChromeStub['permissions']> = {}): ChromeStub {
	const stub: ChromeStub = {
		runtime: { id: 'test-extension' },
		permissions: {
			contains: permissions.contains ?? (() => Promise.resolve(false)),
			request: permissions.request ?? (() => Promise.resolve(false)),
			getAll: permissions.getAll ?? (() => Promise.resolve({ origins: [] })),
			remove: permissions.remove ?? (() => Promise.resolve(true)),
			onAdded: permissions.onAdded ?? { addListener: () => {}, removeListener: () => {} },
			onRemoved: permissions.onRemoved ?? { addListener: () => {}, removeListener: () => {} },
		},
	}
	;(globalThis as { chrome?: unknown }).chrome = stub
	return stub
}

afterEach(() => {
	delete (globalThis as { chrome?: unknown }).chrome
})

describe('hasHostAccess', () => {
	it('treats loopback as an ordinary host, because nothing is granted at install time', async () => {
		const contains = vi.fn(() => Promise.resolve(true))
		stubChrome({ contains })
		await expect(hasHostAccess('http://localhost:8080/v1')).resolves.toBe(true)
		await expect(hasHostAccess('http://127.0.0.1:11434')).resolves.toBe(true)
		expect(contains).toHaveBeenCalledWith({ origins: ['http://localhost/*'] })
		expect(contains).toHaveBeenCalledWith({ origins: ['http://127.0.0.1/*'] })
	})

	it('reports the missing loopback grant like any other', async () => {
		stubChrome({ contains: () => Promise.resolve(false) })
		await expect(hasHostAccess('http://localhost:9931/v1')).resolves.toBe(false)
	})

	it('queries the portless pattern for a network host', async () => {
		const contains = vi.fn(() => Promise.resolve(true))
		stubChrome({ contains })
		await expect(hasHostAccess('http://llm.example.com:8080/v1')).resolves.toBe(true)
		expect(contains).toHaveBeenCalledWith({ origins: ['http://llm.example.com/*'] })
	})

	it('reports false when the grant is missing or the query fails', async () => {
		stubChrome({ contains: () => Promise.resolve(false) })
		await expect(hasHostAccess('https://llm.example.com/v1')).resolves.toBe(false)

		stubChrome({ contains: () => Promise.reject(new Error('no such permission')) })
		await expect(hasHostAccess('https://llm.example.com/v1')).resolves.toBe(false)
	})
})

describe('requestHostAccess', () => {
	it('asks for the portless pattern and returns the decision', async () => {
		const request = vi.fn(() => Promise.resolve(true))
		stubChrome({ request })
		await expect(requestHostAccess('http://llm.example.com:8080/v1')).resolves.toBe(true)
		expect(request).toHaveBeenCalledWith({ origins: ['http://llm.example.com/*'] })
	})

	it('returns false when the user declines', async () => {
		stubChrome({ request: () => Promise.resolve(false) })
		await expect(requestHostAccess('http://llm.example.com:8080/v1')).resolves.toBe(false)
	})

	it('returns false instead of throwing when the prompt is unavailable', async () => {
		stubChrome({ request: () => Promise.reject(new Error('This function must be called during a user gesture')) })
		await expect(requestHostAccess('http://llm.example.com:8080/v1')).resolves.toBe(false)
	})

	it('asks for loopback too, because the manifest grants no site at install time', async () => {
		const request = vi.fn(() => Promise.resolve(true))
		stubChrome({ request })
		await expect(requestHostAccess('http://localhost:8080/v1')).resolves.toBe(true)
		expect(request).toHaveBeenCalledWith({ origins: ['http://localhost/*'] })
	})
})

describe('supportsOriginListing', () => {
	it('is true where the browser can be asked what it has granted', () => {
		stubChrome()
		expect(supportsOriginListing()).toBe(true)
	})

	it('is false outside an extension, so Settings can say why the list is missing', () => {
		expect(supportsOriginListing()).toBe(false)
	})
})

describe('listGrantedOrigins', () => {
	it('reports every origin the browser holds, required and optional alike', async () => {
		const getAll = vi.fn(() => Promise.resolve({ origins: ['http://127.0.0.1/*', 'https://example.com/*'] }))
		stubChrome({ getAll })
		await expect(listGrantedOrigins()).resolves.toEqual(['http://127.0.0.1/*', 'https://example.com/*'])
	})

	it('reports nothing when the browser answers with no origins key', async () => {
		stubChrome({ getAll: () => Promise.resolve({}) })
		await expect(listGrantedOrigins()).resolves.toEqual([])
	})

	it('answers null rather than an empty list when the read fails', async () => {
		stubChrome({ getAll: () => Promise.reject(new Error('no such permission')) })
		await expect(listGrantedOrigins()).resolves.toBeNull()
	})

	it('answers null outside an extension, where there is nothing to answer with', async () => {
		await expect(listGrantedOrigins()).resolves.toBeNull()
	})
})

describe('removeHostAccess', () => {
	it('gives up exactly the pattern the list showed', async () => {
		const remove = vi.fn(() => Promise.resolve(true))
		stubChrome({ remove })
		await expect(removeHostAccess('https://example.com/*')).resolves.toBe(true)
		expect(remove).toHaveBeenCalledWith({ origins: ['https://example.com/*'] })
	})

	it('reports false when Chrome refuses, so the row can say the grant is still there', async () => {
		stubChrome({ remove: () => Promise.resolve(false) })
		await expect(removeHostAccess('http://127.0.0.1/*')).resolves.toBe(false)
	})

	it('reports false instead of throwing for a required host', async () => {
		stubChrome({ remove: () => Promise.reject(new Error('Cannot remove required permission')) })
		await expect(removeHostAccess('http://127.0.0.1/*')).resolves.toBe(false)
	})
})

describe('onHostAccessChanged', () => {
	it('subscribes one handler to a grant and to a removal, and unsubscribes it from both', () => {
		const added = { addListener: vi.fn<(listener: Listener) => void>(), removeListener: vi.fn() }
		const removed = { addListener: vi.fn<(listener: Listener) => void>(), removeListener: vi.fn() }
		stubChrome({ onAdded: added, onRemoved: removed })

		const listener = vi.fn()
		const unsubscribe = onHostAccessChanged(listener)

		const handler = added.addListener.mock.calls[0]?.[0]
		expect(handler).toBeTypeOf('function')
		// The same handler serves both events, so a removal reaches a page that only listens for
		// an addition — which is the whole point of one event here.
		expect(removed.addListener).toHaveBeenCalledWith(handler)

		handler?.()
		expect(listener).toHaveBeenCalledTimes(1)

		unsubscribe()
		expect(added.removeListener).toHaveBeenCalledWith(handler)
		expect(removed.removeListener).toHaveBeenCalledWith(handler)
	})

	it('does nothing outside an extension', () => {
		expect(() => onHostAccessChanged(() => {})()).not.toThrow()
	})
})
