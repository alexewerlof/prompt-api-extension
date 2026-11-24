import { describe, expect, it } from 'vitest'
import type { McpServerSettings, ProviderSettings } from './types'
import {
	HOST_ACCESS_COPY,
	HOST_GRANT_COPY,
	describeOriginUse,
	hostOf,
	optionalOrigins,
	originPattern,
	originSite,
	originUsesFrom,
} from './host-access'

const provider = (overrides: Partial<ProviderSettings> = {}): ProviderSettings => ({
	id: 'local',
	label: 'Fake local server',
	models: [],
	...overrides,
})

const mcpServer = (overrides: Partial<McpServerSettings> = {}): McpServerSettings => ({
	id: 'work',
	label: 'Work',
	url: 'http://127.0.0.1:9000/mcp',
	headers: {},
	enabled: true,
	autoApprove: false,
	autoApproveTools: [],
	disabledTools: [],
	stripOrigin: false,
	...overrides,
})

const settingsWith = (providers: ProviderSettings[], mcp: McpServerSettings[] = []) => ({
	providers,
	tools: { enabled: [], autoApprove: [], mcp },
})

describe('originPattern', () => {
	it('keeps the scheme and host', () => {
		expect(originPattern('https://api.openai.com/v1')).toBe('https://api.openai.com/*')
	})

	it('drops the port, because host permissions cover every port on a host', () => {
		expect(originPattern('http://llm.example.com:8080/v1')).toBe('http://llm.example.com/*')
	})

	it('keeps IPv6 brackets', () => {
		expect(originPattern('http://[::1]:8080/v1')).toBe('http://[::1]/*')
	})

	it('rejects non-http schemes and unparsable input', () => {
		expect(originPattern('file:///tmp/models')).toBeNull()
		expect(originPattern('llm.example.com:8080')).toBeNull()
		expect(originPattern('')).toBeNull()
	})
})

describe('hostOf', () => {
	it('includes the port for display', () => {
		expect(hostOf('http://llm.example.com:8080/v1')).toBe('llm.example.com:8080')
	})

	it('falls back to the raw input', () => {
		expect(hostOf('not a url')).toBe('not a url')
	})
})

describe('optionalOrigins', () => {
	it('drops a host the manifest requires, because Chrome will not remove it', () => {
		expect(optionalOrigins(['http://127.0.0.1/*', 'https://example.com/*'], ['http://127.0.0.1/*'])).toEqual([
			'https://example.com/*',
		])
	})

	it('lists everything when the manifest requires nothing', () => {
		expect(optionalOrigins(['https://example.com/*'], [])).toEqual(['https://example.com/*'])
	})

	it('sorts and de-duplicates, so a second read cannot reorder the list', () => {
		expect(optionalOrigins(['https://b.example/*', 'https://a.example/*', 'https://b.example/*'], [])).toEqual([
			'https://a.example/*',
			'https://b.example/*',
		])
	})

	it('has nothing to offer when nothing is granted', () => {
		expect(optionalOrigins([], ['http://127.0.0.1/*'])).toEqual([])
	})
})

describe('originSite', () => {
	it('names the host of a pattern, which is what a sentence needs', () => {
		expect(originSite('https://example.com/*')).toBe('example.com')
		expect(originSite('http://[::1]/*')).toBe('[::1]')
	})

	it('accepts the path form Chrome sometimes reports', () => {
		expect(originSite('https://example.com/')).toBe('example.com')
	})

	it('says "all sites" for a wildcard host rather than printing the asterisk', () => {
		expect(originSite('https://*/*')).toBe(HOST_ACCESS_COPY.allSites)
	})

	it('falls back to the pattern itself when it is not one', () => {
		expect(originSite('<all_urls>')).toBe('<all_urls>')
	})
})

describe('originUsesFrom', () => {
	it('names the provider a grant belongs to', () => {
		const uses = originUsesFrom(settingsWith([provider({ baseURL: 'http://127.0.0.1:11434/v1' })]))
		expect(uses.get('http://127.0.0.1/*')).toEqual({ kind: 'provider', label: 'Fake local server' })
	})

	it('names an MCP server the same way', () => {
		const uses = originUsesFrom(settingsWith([], [mcpServer({ label: 'Work', url: 'https://mcp.example/mcp' })]))
		expect(uses.get('https://mcp.example/*')).toEqual({ kind: 'mcp', label: 'Work' })
	})

	it('skips a provider that has no address yet', () => {
		expect(originUsesFrom(settingsWith([provider()])).size).toBe(0)
	})

	it('lets the first configured server name a shared host', () => {
		const uses = originUsesFrom(
			settingsWith(
				[provider({ label: 'Model', baseURL: 'http://127.0.0.1:11434/v1' })],
				[mcpServer({ label: 'Tools', url: 'http://127.0.0.1:9000/mcp' })],
			),
		)
		expect(uses.get('http://127.0.0.1/*')?.label).toBe('Model')
	})

	it('falls back to the id when a server has no label', () => {
		const uses = originUsesFrom(settingsWith([provider({ label: '', baseURL: 'https://example.com/v1' })]))
		expect(uses.get('https://example.com/*')?.label).toBe('local')
	})
})

describe('describeOriginUse', () => {
	it('says what the server is, then which one', () => {
		expect(describeOriginUse({ kind: 'provider', label: 'Fake local server' })).toBe(
			'Model server · Fake local server',
		)
		expect(describeOriginUse({ kind: 'mcp', label: 'Work' })).toBe('MCP server · Work')
	})
})

describe('HOST_ACCESS_COPY', () => {
	it('names the site in every sentence a removal produces', () => {
		expect(HOST_ACCESS_COPY.confirm('example.com')).toBe('Remove access to example.com?')
		expect(HOST_ACCESS_COPY.removed('example.com')).toBe('Access to example.com was removed.')
		expect(HOST_ACCESS_COPY.failed('example.com')).toBe('Chrome did not remove access to example.com.')
	})

	it('never calls the list an allowlist or a permission', () => {
		const sentences = [HOST_ACCESS_COPY.hint, HOST_ACCESS_COPY.empty, HOST_ACCESS_COPY.unavailable]
		for (const sentence of sentences) expect(sentence).not.toMatch(/allow ?list|whitelist/i)
	})
})

describe('HOST_GRANT_COPY', () => {
	it('names the button and the answer in the words Settings shows', () => {
		expect(HOST_GRANT_COPY.check).toBe('Check access')
		expect(HOST_GRANT_COPY.granted).toBe('Host access granted.')
	})

	it('names the host a refusal is about, port included', () => {
		expect(HOST_GRANT_COPY.missing('llm.example.com:8080')).toBe(
			'Chrome has not granted access to llm.example.com:8080.',
		)
	})

	it('never tells the reader to press a button that no longer exists', () => {
		const sentences = [HOST_GRANT_COPY.check, HOST_GRANT_COPY.granted, HOST_GRANT_COPY.missing('example.com')]
		for (const sentence of sentences) expect(sentence).not.toMatch(/grant host access/i)
	})
})
