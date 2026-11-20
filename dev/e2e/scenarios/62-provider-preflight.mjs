import assert from 'node:assert/strict'
import { localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '62-provider-preflight'

/**
 * A provider request has to prove the server is there before it may carry the key.
 *
 * The case that motivated this: a remote provider on plain HTTP, reached over a VPN that was
 * not connected. The request goes to an unreachable private address, but the `Authorization`
 * header and the whole prompt are already on the wire for the network to read. So three
 * promises, one per part:
 *
 * 1. no grant, no request — nothing is sent at all;
 * 2. an unreachable host, no credential — the probe carries no `authorization` header;
 * 3. a host that answers like a model server, then the key — and only then.
 *
 * The CORS handling in parts 2 and 3 is an artefact of the harness: the panel there is an
 * ordinary web page crossing origins, so the browser preflights the authenticated POST. A real
 * extension holds the host grant and sends no preflight, which is exactly why the probe matters
 * — nothing else stands between the token and the network.
 */

/** The remote address used for the tests. It never resolves; Playwright answers for it. */
const REMOTE = 'http://llm.example.com/v1'

/** A provider on `endpoint`, with a key, so a leak would be visible. */
function remoteSettings(endpoint, apiKey = 'secret-token') {
	return localSettings(endpoint, {
		providers: [
			{
				id: 'remote',
				label: 'Remote server',
				baseURL: endpoint,
				apiKey,
				models: ['fake-model'],
				contextWindowOverride: 32_000,
			},
		],
		defaultModel: { providerId: 'remote', modelId: 'fake-model' },
	})
}

const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'authorization, content-type, accept',
	'access-control-allow-methods': 'GET, POST, OPTIONS',
}

/**
 * Open the panel with the next part's settings.
 *
 * The shim keeps `chrome.storage` in `sessionStorage` and lets a persisted value win over the
 * scenario config, which is what makes a reload keep a chat. Here it is in the way: a second
 * part has to start from its own provider, so the previous part's store is dropped first.
 * Each part also uses its own `dbName`, so no chat is restored either.
 */
async function reopen(ctx, config) {
	await ctx.page.evaluate(() => sessionStorage.clear())
	await ctx.open(config)
}

/** Submit one prompt and return the error card it ends with. */
async function promptAndFail(page, prompt = 'Are you there?') {
	await page.locator('.composer__input').fill(prompt)
	await page.locator('button[aria-label="Submit"]').click()
	await page.locator('.message__error').waitFor()
	return page.locator('.message__error').textContent()
}

export async function run(ctx) {
	// A refused connection is reported by the browser itself, before the app sees it.
	ctx.expectConsoleError(/Failed to load resource/)

	const server = await startFakeModelServer({ chunks: ['Hello', ' from', ' the', ' remote', '.'] })
	try {
		/* 1. No grant, no request. Nothing is granted at install time, so this is the state of a
		 *    fresh profile — including for a server on this machine. */
		await ctx.open({ settings: localSettings(server.endpoint), hostAccess: 'deny', dbName: 'lbai-62-grant' })
		const denied = await promptAndFail(ctx.page)
		assert.match(denied, /does not have permission for 127\.0\.0\.1:\d+/)
		assert.equal(server.requests.length, 0, 'a request without a grant must not be sent')

		/* 2. A host that does not answer. The probe goes out; the key does not. */
		await reopen(ctx, { settings: remoteSettings(REMOTE), dbName: 'lbai-62-unreachable' })
		const { page } = ctx

		const unreachable = []
		await page.route('http://llm.example.com/**', async (route) => {
			const request = route.request()
			unreachable.push({
				url: request.url(),
				method: request.method(),
				authorization: (await request.allHeaders()).authorization,
			})
			await route.abort('connectionrefused')
		})

		const silent = await promptAndFail(page)
		assert.match(silent, /Nothing answered at llm\.example\.com/)
		// The sentence a user needs: their key did not leave the browser with the attempt.
		assert.match(silent, /API key stayed in this browser/)
		assert.match(silent, /VPN is connected/)

		// Exactly one request, a keyless probe of the model list, and then nothing else.
		assert.equal(unreachable.length, 1, JSON.stringify(unreachable))
		assert.equal(unreachable[0].method, 'GET')
		assert.match(unreachable[0].url, /\/v1\/models$/)
		assert.equal(unreachable[0].authorization, undefined, 'the probe must never carry the key')

		await page.unroute('http://llm.example.com/**')

		/* 3. A host that answers like a model server — a JSON 401, which is what a key-protected
		 *    llama.cpp says. The probe passes and only then does the key travel. */
		await reopen(ctx, { settings: remoteSettings(REMOTE), dbName: 'lbai-62-reached' })

		const reached = []
		await page.route('http://llm.example.com/**', async (route) => {
			const request = route.request()
			reached.push({
				url: request.url(),
				method: request.method(),
				authorization: (await request.allHeaders()).authorization,
			})

			// Only the harness needs these: a real extension holds the grant and sends no
			// preflight for the authenticated POST.
			if (request.method() === 'OPTIONS') {
				await route.fulfill({ status: 204, headers: CORS })
				return
			}
			if (request.url().endsWith('/v1/models')) {
				await route.fulfill({
					status: 401,
					headers: { ...CORS, 'content-type': 'application/json' },
					body: JSON.stringify({ error: { message: 'Invalid API key' } }),
				})
				return
			}
			// The completion is stopped right after its headers are read: the assertion is about
			// what it carried, not about the answer it would have streamed.
			await route.abort('connectionrefused')
		})

		const afterGate = await promptAndFail(page)
		// The gate opened: this is the ordinary network failure after it, not the probe's.
		assert.match(afterGate, /Could not reach the provider/)
		assert.doesNotMatch(afterGate, /Nothing answered/)

		const probe = reached.find((entry) => entry.method === 'GET' && entry.url.endsWith('/v1/models'))
		const completion = reached.find((entry) => entry.method === 'POST' && entry.url.endsWith('/chat/completions'))
		assert.ok(probe, JSON.stringify(reached))
		assert.equal(probe.authorization, undefined, 'the probe is sent before the key exists')
		assert.ok(completion, JSON.stringify(reached))
		assert.equal(completion.authorization, 'Bearer secret-token', 'the key follows a server that answered')
	} finally {
		await server.close()
	}
}
