/**
 * The vocabulary of a host grant: the match pattern an origin is granted by, and the words for
 * listing one.
 *
 * Chrome grants an origin as a match pattern, and it asks for one by hostname — never by port
 * or path — so `http://llm.example.com:8080/v1` is granted as `http://llm.example.com/*`, the
 * same string the prompt names. That mapping lives here rather than beside the `chrome.*` calls
 * because two surfaces need it: the platform layer, which asks and checks, and the list in
 * Settings, which matches a grant against the server that uses it. A second copy of the rule
 * would let the pattern the browser holds and the pattern the page compares disagree.
 *
 * Nothing here touches `chrome` — `src/platform/permissions.ts` is where a grant is asked for
 * or given up, and this module only says what one looks like.
 */

import type { AppSettings } from './types'

/**
 * Host permissions are port-agnostic in Chrome: granting `http://llm.example.com/*` also
 * covers `http://llm.example.com:8080/`. The pattern therefore carries the hostname only,
 * which matches the wording of the prompt Chrome shows the user.
 */
function parseOrigin(url: string): { pattern: string; host: string } | null {
	try {
		const parsed = new URL(url)
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
		return { pattern: `${parsed.protocol}//${parsed.hostname}/*`, host: parsed.hostname }
	} catch {
		return null
	}
}

/** `https://api.openai.com/v1` -> `https://api.openai.com/*` */
export function originPattern(url: string): string | null {
	return parseOrigin(url)?.pattern ?? null
}

/** The host of `url` as the user typed it (port included), or the raw input when it does not parse. */
export function hostOf(url: string): string {
	try {
		return new URL(url).host
	} catch {
		return url
	}
}

/** What a grant is for, as far as the saved settings can tell: a model server or an MCP server. */
export type OriginUseKind = 'provider' | 'mcp'

export interface OriginUse {
	kind: OriginUseKind
	label: string
}

const ORIGIN_USE_KINDS: Record<OriginUseKind, string> = {
	provider: 'Model server',
	mcp: 'MCP server',
}

/** `Model server · Fake local server` — the second line of a granted origin's row. */
export function describeOriginUse(use: OriginUse): string {
	return `${ORIGIN_USE_KINDS[use.kind]} · ${use.label}`
}

/**
 * Which configured server reaches each origin, keyed by the pattern a grant is held as.
 *
 * One line is one answer: when several servers share a host — a provider and an MCP endpoint on
 * the same machine — the first one configured names it. A grant no saved server explains is
 * simply absent, because the page would otherwise have to invent where it came from.
 */
export function originUsesFrom(settings: Pick<AppSettings, 'providers' | 'tools'>): Map<string, OriginUse> {
	const uses = new Map<string, OriginUse>()
	const add = (pattern: string | null, use: OriginUse) => {
		if (pattern && !uses.has(pattern)) uses.set(pattern, use)
	}
	for (const provider of settings.providers) {
		add(provider.baseURL ? originPattern(provider.baseURL) : null, {
			kind: 'provider',
			label: provider.label || provider.id,
		})
	}
	for (const server of settings.tools.mcp) {
		add(originPattern(server.url), { kind: 'mcp', label: server.label || server.id })
	}
	return uses
}

/**
 * The granted origins the user can give up, which is every one the manifest does not require.
 *
 * `chrome.permissions.getAll()` reports both: the `host_permissions` the install already holds
 * and the ones granted since. Chrome refuses to remove a required host, so listing one would
 * offer a button that cannot work. Sorted, because Chrome reports them in no promised order and
 * a list that reshuffles on every read is a list nobody can find anything in.
 */
export function optionalOrigins(granted: readonly string[], required: readonly string[]): string[] {
	const permanent = new Set(required)
	return [...new Set(granted)].filter((origin) => !permanent.has(origin)).sort()
}

/**
 * The site a pattern names, for a question or a message: `example.com`, `[::1]`, `all sites`.
 *
 * The row itself shows the pattern — that is the string a removal takes — so this is only for
 * the sentence beside it, where a URL pattern would read as a technical detail.
 */
export function originSite(pattern: string): string {
	const host = /^[^:]+:\/\/([^/]+)/.exec(pattern)?.[1] ?? pattern
	return host === '*' ? HOST_ACCESS_COPY.allSites : host
}

/**
 * The section's copy, in one place: what the list is, the two states it can be empty in, and
 * the three sentences a removal can end with.
 */
export const HOST_ACCESS_COPY = {
	/** Under the card's title, outside it: what these rows are and what removing one costs. */
	hint:
		'Each site here was granted by a prompt you answered — saving a model server, or adding a page to a chat. ' +
		'Removing one stops new pages being read there; a page already in a chat keeps the copy it was added with.',
	loading: 'Checking…',
	empty:
		'No sites have been granted. Chrome asks for a site when you save a model server or add a page to a chat, ' +
		'and it is listed here afterwards.',
	unavailable: 'The installed extension owns the list of sites it may read, so there is nothing to show here.',
	readFailed: 'Chrome did not answer with the sites it has granted. Reload this page to ask again.',
	/** The question that replaces the row's second line while it waits for an answer. */
	confirm: (site: string) => `Remove access to ${site}?`,
	/** A row's action needs its own name: every row carries the same word. */
	removeTitle: (site: string) => `Remove access to ${site}`,
	removed: (site: string) => `Access to ${site} was removed.`,
	failed: (site: string) => `Chrome did not remove access to ${site}.`,
	allSites: 'all sites',
} as const

/**
 * The words on the Base URL's own grant control, in one place.
 *
 * The button **asks** rather than checks: Chrome's `permissions.request()` resolves `true`
 * without a prompt for an origin that is already granted and raises its dialog for one that is
 * not, so a single press either confirms the tick or asks for the grant. That is why there is
 * one button and no second one in the answer underneath it — a refusal leaves the sentence
 * naming the host, and the same button is the retry.
 */
export const HOST_GRANT_COPY = {
	/** The button beside the address. Sentence case, like every other control in Settings. */
	check: 'Check access',
	/** The answer when the origin is held — the dialog never appeared. */
	granted: 'Host access granted.',
	/** The answer when the user refused the prompt, or Chrome could not raise one. */
	missing: (host: string) => `Chrome has not granted access to ${host}.`,
} as const
