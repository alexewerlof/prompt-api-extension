import type { McpServerSettings } from '../core/types'
import { describeMcpProbeFailure, insecureEndpoint, type ProbeResult } from '../core/endpoint'
import { hasHostAccess, hostOf } from '../platform/permissions'
import { PROBE_TIMEOUT_MS, type ProbeOptions } from '../providers/probe'
import { AppError } from '../providers/errors'
import { isHttpUrl } from '../core/mcp'

/**
 * Prove an MCP server answers before a request that carries its headers is sent.
 *
 * MCP's authorization is optional, but a server that *does* use it needs `Authorization` on
 * every HTTP request, `initialize` included — there is no unauthenticated bootstrap step to
 * borrow. What the transport does give us is a request that carries no body and needs no
 * session: a `GET` of the MCP endpoint, whose only job is to open the server's notification
 * stream. The specification says a server MUST either answer it with `text/event-stream` or
 * refuse it with `405 Method Not Allowed`, and both of those are answers a random device on a
 * private address cannot produce by accident.
 *
 * So the classification is the transport's own vocabulary rather than a guessed JSON shape:
 *
 * - `200` + `text/event-stream` — the stream this GET exists to open;
 * - `405` — "this server offers no stream", which the spec names explicitly;
 * - `401`/`403` — a server asking for credentials, which the spec requires to carry
 *   `WWW-Authenticate`, and which a JSON body also proves;
 * - any other JSON — a JSON-RPC error is still the server talking.
 *
 * `403` is the interesting one: a server that rejects browser origins (`stripOrigin` exists for
 * exactly those) answers 403 to this probe and is perfectly reachable. Treating it as a failure
 * would disable working servers, so the rule is "JSON of any status is the server".
 *
 * The `GET` is the probe and nothing more: a real session still starts with a `POST
 * initialize`, which is why this never stands in for connecting.
 */

/** Does this response come from an MCP server, rather than from whatever owns the address? */
function looksLikeMcp(response: Response): boolean {
	// The spec's own answer for "no stream here". A router does not produce it.
	if (response.status === 405) return true

	const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
	if (contentType.includes('text/event-stream')) return true
	if (contentType.includes('json')) return true

	// A 401 has to say how to authenticate; no other server has a reason to.
	return (response.status === 401 || response.status === 403) && response.headers.has('www-authenticate')
}

/**
 * Ask the MCP endpoint who is there, over the one verb that needs no body and no session.
 *
 * The `Accept` header is the specification's own: a client listening for server messages
 * announces `text/event-stream`. `Accept` is CORS-safelisted, so in the browser harness this
 * request goes out without a preflight, exactly like it does in the extension.
 *
 * The stream is opened and dropped in the same breath — the answer lives in the response
 * headers, and a server that keeps the connection open (the normal case) would otherwise hold
 * it until the timeout. An abort is rethrown rather than classified, so a Stop during the probe
 * still reads as a Stop.
 */
export async function probeMcpServer(url: string, options: ProbeOptions = {}): Promise<ProbeResult> {
	const timeout = AbortSignal.timeout(options.timeoutMs ?? PROBE_TIMEOUT_MS)
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

	let response: Response
	try {
		response = await fetch(url, {
			method: 'GET',
			// No `server.headers` on purpose: this request exists to be sent before they are.
			headers: { Accept: 'text/event-stream' },
			credentials: 'omit',
			cache: 'no-store',
			// A captive portal redirects to its login page; refusing to follow is what turns
			// "something answered" into "something that is not the server".
			redirect: 'manual',
			signal,
		})
	} catch (error) {
		if (options.signal?.aborted) throw error
		return 'unreachable'
	}

	// Nothing will read the body, and an SSE stream never ends by itself.
	void response.body?.cancel().catch(() => {})

	if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
		return 'not-server'
	}

	return looksLikeMcp(response) ? 'reachable' : 'not-server'
}

/**
 * The gate `buildMcpTools` and `refreshMcpServer` put in front of `connect()`.
 *
 * Unlike a provider, an unreachable MCP server is not a failed turn: it is skipped, with a
 * warning, and the chat carries on. So this throws and the caller turns that into a warning —
 * the same path a refused connection already took. Loopback and https skip the probe, so the
 * ordinary local setup pays nothing and TLS or an `ssh -L` tunnel removes the probe outright.
 */
export async function ensureMcpServerReachable(server: McpServerSettings, options: ProbeOptions = {}): Promise<void> {
	// Saving the server is what raises the grant; without it there is nothing to probe.
	if (isHttpUrl(server.url) && !(await hasHostAccess(server.url))) {
		throw new AppError(
			'permission',
			`The extension does not have permission for ${hostOf(server.url)}. Save the server to grant it.`,
		)
	}

	if (insecureEndpoint(server.url) === null) return

	const result = await probeMcpServer(server.url, options)
	if (result === 'reachable') return
	throw new AppError('network', describeMcpProbeFailure(result, hostOf(server.url)))
}
