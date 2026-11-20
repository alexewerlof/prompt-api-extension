import type { ProviderSettings } from '../core/types'
import { describeProbeFailure, insecureEndpoint, type ProbeResult } from '../core/endpoint'
import { hasHostAccess, hostOf } from '../platform/permissions'
import { AppError } from './errors'
import { DEFAULT_BASE_URL, normalizeBaseURL } from './registry'

export type { ProbeResult }

/**
 * Prove an endpoint answers before a request that carries the API key is sent.
 *
 * A remote provider reached over plain HTTP is the one case where the key and the prompt body
 * cross a network any middlebox can read. The usual reason that happens is a VPN that was not
 * connected: the request goes to an address that is simply unreachable, so the token was
 * handed to a network that had nowhere to deliver it. A probe is cheap because it carries
 * nothing worth reading — no `Authorization`, no page text — and it answers the only question
 * that matters before the key leaves: is there a server at the other end at all?
 *
 * The second question is subtler and this is why "did anything answer" is not enough: a
 * private address such as `192.168.1.10:8080` is the most common address in the world, so on
 * a public network something usually *does* answer — the cafe's router, another guest's
 * laptop. A bare reachability check would call that reachable and send the key to a stranger.
 * The probe therefore also asks whether the answer looks like a model server, using the one
 * fingerprint a random device cannot fake by accident: JSON with an OpenAI-shaped body, or a
 * JSON `401`/`403` from a key-protected server. A captive portal's HTML login page fails both.
 *
 * This is mitigation, not encryption. Over plain HTTP anything that can answer can also
 * pretend to be the right thing to answer; the real fix is an https endpoint, a loopback
 * tunnel (`ssh -L`) or a VPN whose DNS name stops resolving when the tunnel is down.
 */

/** How long a probe may take before the endpoint counts as unreachable. */
export const PROBE_TIMEOUT_MS = 2_000

export interface ProbeOptions {
	/** The run's own abort signal, so a Stop during the probe is still a Stop. */
	signal?: AbortSignal
	/** Overrides `PROBE_TIMEOUT_MS`, for a server that is slow to accept a connection. */
	timeoutMs?: number
}

/**
 * Ask `${base}/models` who is there, without a credential.
 *
 * The classification is deliberate about `401`: a key-protected server answering
 * `401 application/json` is the expected, healthy answer and must count as reachable, while a
 * router answering `200 text/html` must not. Status alone cannot tell those apart, so the
 * content type carries the verdict.
 *
 * An abort is rethrown rather than classified: the user pressed Stop, and reporting that as
 * "unreachable" would send them looking for a server that was there all along.
 */
export async function probeProvider(baseURL: string, options: ProbeOptions = {}): Promise<ProbeResult> {
	const base = normalizeBaseURL(baseURL, DEFAULT_BASE_URL)
	const timeout = AbortSignal.timeout(options.timeoutMs ?? PROBE_TIMEOUT_MS)
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

	let response: Response
	try {
		response = await fetch(`${base}/models`, {
			// Nothing secret here on purpose: this request exists to be sent before the key is.
			headers: { Accept: 'application/json' },
			// The provider's own headers are not sent either — they carry the bearer token.
			credentials: 'omit',
			cache: 'no-store',
			// A captive portal answers with a redirect to its login page. Refusing to follow it
			// is what turns "something answered" into "something that is not the server".
			redirect: 'manual',
			signal,
		})
	} catch (error) {
		if (options.signal?.aborted) throw error
		return 'unreachable'
	}

	// `opaqueredirect` is what `redirect: 'manual'` reports in a browser; the status check is
	// the same fact from a fetch implementation that reports the code instead.
	if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
		return 'not-server'
	}

	const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
	if (!contentType.includes('json')) return 'not-server'

	if (response.ok) {
		// An unauthenticated list: the shape is what says it is an OpenAI-compatible server,
		// rather than some device that happens to answer JSON with a 200.
		try {
			const body = (await response.json()) as { data?: unknown; models?: unknown }
			if (!Array.isArray(body.data) && !Array.isArray(body.models)) return 'not-server'
		} catch {
			return 'not-server'
		}
	}

	return 'reachable'
}

/**
 * The gate every request path goes through: permission first, then the probe where it counts.
 *
 * Loopback and https endpoints skip the probe entirely, so the ordinary local setup and every
 * encrypted endpoint pay no extra latency — and the two ways to fix a remote server each remove
 * the probe as a side effect (an `ssh -L` tunnel makes it loopback, TLS makes it https).
 */
export async function ensureProviderReachable(provider: ProviderSettings, options: ProbeOptions = {}): Promise<void> {
	const base = normalizeBaseURL(provider.baseURL, DEFAULT_BASE_URL)

	if (!(await hasHostAccess(base))) {
		throw new AppError(
			'permission',
			`The extension does not have permission for ${hostOf(base)}. Save the provider to grant it.`,
		)
	}

	// A keyless probe is only worth its latency where the key would otherwise cross a network
	// readable: an https endpoint encrypts it, and loopback never leaves the machine.
	if (insecureEndpoint(base) === null) return

	const result = await probeProvider(base, options)
	if (result === 'reachable') return
	throw new AppError('network', describeProbeFailure(result, hostOf(base)))
}
