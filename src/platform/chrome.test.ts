import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	extensionSiteDetailsUrl,
	getManifest,
	hasBackgroundWorker,
	openExtensionSiteDetails,
	openPlatformSettings,
	platformSettingsUrl,
} from './chrome'

const EXTENSION_ID = 'pbapheoahbjhbmokcapedhmnblfgiik'
const EXTENSIONS_URL = `chrome://extensions/?id=${EXTENSION_ID}`
const SITE_DETAILS_URL = `chrome://settings/content/siteDetails?site=chrome-extension://${EXTENSION_ID}`

type ChromeStub = {
	runtime: {
		id: string
		getURL: (path: string) => string
		getManifest?: () => { name: string; version: string }
		sendMessage?: (message: unknown) => Promise<unknown>
	}
	tabs: { create: (properties: { url: string }) => Promise<{ id: number }> }
}

function stubChrome(): ChromeStub {
	const stub: ChromeStub = {
		runtime: { id: EXTENSION_ID, getURL: (path) => `chrome-extension://${EXTENSION_ID}/${path}` },
		tabs: { create: () => Promise.resolve({ id: 1 }) },
	}
	;(globalThis as { chrome?: unknown }).chrome = stub
	return stub
}

afterEach(() => {
	delete (globalThis as { chrome?: unknown }).chrome
})

describe('hasBackgroundWorker', () => {
	it('is false on a plain page, which has no chrome namespace at all', () => {
		expect(hasBackgroundWorker()).toBe(false)
	})

	it('is false when the namespace is there but nothing listens', () => {
		// A browser that is not Chrome still has a `chrome.runtime` on an ordinary page; the panel
		// must boot there rather than waiting on a request nobody answers.
		stubChrome()
		expect(hasBackgroundWorker()).toBe(false)
	})

	it('is true inside the extension, where the worker can be woken', () => {
		const chromeApi = stubChrome()
		chromeApi.runtime.sendMessage = () => Promise.resolve({ ok: true, value: null })
		expect(hasBackgroundWorker()).toBe(true)
	})
})

describe('getManifest', () => {
	it('reads the browser’s own manifest inside the extension', () => {
		const chromeApi = stubChrome()
		chromeApi.runtime.getManifest = () => ({ name: 'Local Browser AI', version: '3.0.0' })

		expect(getManifest()).toMatchObject({ name: 'Local Browser AI', version: '3.0.0' })
	})

	it('falls back to the injected manifest on a host with a partial chrome namespace', () => {
		// The VS Code integrated browser exposes `runtime.id` and no `getManifest`; trusting the
		// namespace would throw on the way into boot, where the install stamp is read.
		const partial = { runtime: { id: EXTENSION_ID }, tabs: {} }
		;(globalThis as { chrome?: unknown }).chrome = partial
		;(globalThis as { __LB_AI_MANIFEST__?: unknown }).__LB_AI_MANIFEST__ = {
			name: 'Injected',
			version: '9.9.9',
		}

		expect(getManifest()).toMatchObject({ name: 'Injected', version: '9.9.9' })
		delete (globalThis as { __LB_AI_MANIFEST__?: unknown }).__LB_AI_MANIFEST__
	})

	it('states its own defaults on a plain page', () => {
		expect(getManifest()).toMatchObject({ name: 'Local Browser AI', version: '3.0.0-dev' })
	})
})

describe('platformSettingsUrl', () => {
	it('names this extension on the Extensions page', () => {
		stubChrome()
		expect(platformSettingsUrl()).toBe(EXTENSIONS_URL)
	})

	it('is null outside an extension, where there is no id to name', () => {
		expect(platformSettingsUrl()).toBeNull()
	})
})

describe('openPlatformSettings', () => {
	it('creates one tab on the Extensions page', async () => {
		const chromeApi = stubChrome()
		const create = vi.fn(() => Promise.resolve({ id: 7 }))
		chromeApi.tabs.create = create

		await openPlatformSettings()

		expect(create).toHaveBeenCalledTimes(1)
		expect(create).toHaveBeenCalledWith({ url: EXTENSIONS_URL })
	})

	it('resolves quietly outside an extension', async () => {
		await expect(openPlatformSettings()).resolves.toBeUndefined()
	})
})

describe('extensionSiteDetailsUrl', () => {
	it('names this extension on the site details page', () => {
		stubChrome()
		expect(extensionSiteDetailsUrl()).toBe(SITE_DETAILS_URL)
	})

	it('is null outside an extension, where there is no id to name', () => {
		expect(extensionSiteDetailsUrl()).toBeNull()
	})
})

describe('openExtensionSiteDetails', () => {
	it('creates one tab on the site details page', async () => {
		const chromeApi = stubChrome()
		const create = vi.fn(() => Promise.resolve({ id: 7 }))
		chromeApi.tabs.create = create

		await openExtensionSiteDetails()

		expect(create).toHaveBeenCalledTimes(1)
		expect(create).toHaveBeenCalledWith({ url: SITE_DETAILS_URL })
	})

	it('resolves quietly outside an extension', async () => {
		await expect(openExtensionSiteDetails()).resolves.toBeUndefined()
	})
})
