import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8')) as {
	manifest_version: number
	permissions: string[]
	host_permissions?: string[]
	optional_host_permissions: string[]
	background: { service_worker: string; type: string }
	omnibox: { keyword: string }
	side_panel: { default_path: string }
	options_ui: { page: string; open_in_tab: boolean }
	content_security_policy: { extension_pages: string }
	action: Record<string, unknown>
	icons: Record<string, string>
}

describe('manifest', () => {
	it('is a Manifest V3 extension', () => {
		expect(manifest.manifest_version).toBe(3)
	})

	it('requests only the permissions the app uses', () => {
		expect(new Set(manifest.permissions)).toEqual(
			new Set([
				'sidePanel',
				'scripting',
				'activeTab',
				'tabs',
				'contextMenus',
				'storage',
				'search',
				'offscreen',
				'alarms',
			]),
		)
	})

	it('declares the offscreen document the run host lives in', () => {
		// `chrome.offscreen` is the only host with a DOM and no lifetime cap, so it is where a
		// run can outlive the panel (`ARCHITECTURE.md` §5). The permission is what lets the
		// worker create that document; nothing else in the app uses it.
		expect(manifest.permissions).toContain('offscreen')
	})

	it('declares the alarm that keeps the run host alive', () => {
		// `chrome.alarms` is the only scheduling API that survives a killed service worker, so it
		// is what re-creates a run host that vanished with nobody watching. A `setTimeout` in the
		// worker is a promise Chrome breaks after 30 s idle.
		expect(manifest.permissions).toContain('alarms')
	})

	it('reads tab URLs so Settings is opened once and then focused', () => {
		// `tabs` is what makes `tabs.query()` return `url`, which `openSettings` matches on.
		expect(manifest.permissions).toContain('tabs')
	})

	it('grants no site at install time, loopback included', () => {
		// Page content arrives through `activeTab` (the context menu, the toolbar button and an
		// accepted omnibox suggestion are the gestures) and a provider or MCP endpoint through the
		// prompt the save raises. A `host_permissions` entry here would hand every install a host
		// the user never chose, which is why the key is absent rather than empty.
		expect(manifest.permissions).toContain('activeTab')
		expect(manifest.host_permissions).toBeUndefined()
		// The patterns that are askable still cover loopback, so a local server is one prompt.
		expect(manifest.optional_host_permissions).toEqual(['http://*/*', 'https://*/*'])
	})

	it('loads the service worker as an ES module', () => {
		expect(manifest.background).toEqual({ service_worker: 'background.js', type: 'module' })
	})

	it('answers the lbai keyword in the address bar without a new permission', () => {
		expect(manifest.omnibox.keyword).toBe('lbai')
		// One lowercase word: Chrome matches the keyword exactly and rejects spaces.
		expect(manifest.omnibox.keyword).toMatch(/^[a-z]+$/)
	})

	it('has a side panel and a Settings page', () => {
		expect(manifest.side_panel.default_path).toBe('side-panel.html')
		// `options_ui` is Chrome's manifest key; the page it points at is Settings.
		expect(manifest.options_ui.page).toBe('settings.html')
		expect(manifest.options_ui.open_in_tab).toBe(true)
	})

	it('does not weaken the CSP with eval or remote code', () => {
		const csp = manifest.content_security_policy.extension_pages
		expect(csp).toContain("script-src 'self'")
		expect(csp).not.toContain('unsafe-eval')
		expect(csp).not.toContain('wasm-unsafe-eval')
		expect(csp).not.toContain('http')
	})

	it('opens the panel from the toolbar, so it must not use a popup', () => {
		expect(manifest.action.default_popup).toBeUndefined()
		expect(manifest.action.default_title).toBeTruthy()
	})

	it('ships every declared icon', () => {
		for (const path of Object.values(manifest.icons)) {
			expect(path).toMatch(/^images\/icon-\d+\.png$/)
		}
	})
})
