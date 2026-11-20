import assert from 'node:assert/strict'
import { ALL_TOOLS, localSettings } from '../fixtures.mjs'
import { startFakeModelServer } from '../fake-server.mjs'

export const name = '63-mcp-preflight'

/**
 * An MCP server is probed before the request that carries its headers.
 *
 * A remote server reached over plain HTTP takes its `Authorization` header with it, and MCP
 * needs that header on every request — `initialize` included — so there is no unauthenticated
 * way to say hello. What the transport does offer is a `GET` of the endpoint that opens the
 * notification stream: no body, no session, no credential. Its answer is the fingerprint.
 *
 * Three promises, one per part:
 *
 * 1. nothing answers — the server is skipped and the chat still runs;
 * 2. something answers, but not like an MCP server — also skipped;
 * 3. the endpoint answers like an MCP server — and only then does a request carry the headers.
 *
 * The provider in these tests is loopback (`127.0.0.1`), so it is never probed and the turn's
 * failure mode is the MCP server's alone.
 */

/** The remote address used for the tests. It never resolves; Playwright answers for it. */
const REMOTE = 'http://mcp.example.com/mcp'
const HEADERS = { Authorization: 'Bearer mcp-token' }

const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version',
	'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
}

/** Settings with one remote MCP server and every built-in tool, so a turn can complete. */
function settingsWith(endpoint) {
	return localSettings(endpoint, {
		tools: {
			enabled: ALL_TOOLS,
			autoApprove: ALL_TOOLS,
			mcp: [
				{
					id: 'mcp_remote',
					label: 'Remote tools',
					url: REMOTE,
					headers: HEADERS,
					enabled: true,
					autoApprove: true,
					disabledTools: [],
				},
			],
		},
	})
}

/** Submit one prompt and wait for the answer and the server notice. */
async function runTurn(page) {
	await page.locator('.composer__input').fill('Are you there?')
	await page.locator('button[aria-label="Submit"]').click()
	await page.waitForFunction(() => document.body.innerText.includes('Answer without remote tools.'))
	await page.waitForSelector('.notice--warn')
	return page.locator('.notice--warn').textContent()
}

export async function run(ctx) {
	// A refused connection is reported by the browser itself, before the app sees it.
	ctx.expectConsoleError(/Failed to load resource/)

	const server = await startFakeModelServer({ chunks: ['Answer', ' without', ' remote', ' tools.'] })
	try {
		/* 1. A host that does not answer. The probe goes out; the headers do not. */
		ctx.expectConsoleError(/ERR_CONNECTION_REFUSED|Failed to load resource/)
		await ctx.open({ settings: settingsWith(server.endpoint), dbName: 'lbai-63-unreachable' })
		const { page } = ctx

		const seen = []
		await page.route('http://mcp.example.com/**', async (route) => {
			const request = route.request()
			seen.push({
				url: request.url(),
				method: request.method(),
				authorization: (await request.allHeaders()).authorization,
			})
			await route.abort('connectionrefused')
		})

		const unreachable = await runTurn(page)
		assert.match(unreachable, /Remote tools/)
		assert.match(unreachable, /Nothing answered at mcp\.example\.com/)
		// The sentence a user needs: the token stayed here, and the chat still ran.
		assert.match(unreachable, /headers were not sent/)

		assert.equal(seen.length, 1, JSON.stringify(seen))
		assert.equal(seen[0].method, 'GET')
		assert.equal(seen[0].authorization, undefined, 'the probe must never carry the server headers')
		assert.equal(server.requests.length, 1, 'the turn still reaches the model')

		await page.unroute('http://mcp.example.com/**')

		/* 2. Something answers, and it is not an MCP server — the private-address collision. */
		await ctx.open({ settings: settingsWith(server.endpoint), dbName: 'lbai-63-portal' })

		await page.route('http://mcp.example.com/**', async (route) => {
			await route.fulfill({
				status: 200,
				headers: { ...CORS, 'content-type': 'text/html; charset=utf-8' },
				body: '<html><title>Sign in to Wi-Fi</title></html>',
			})
		})

		const stranger = await runTurn(page)
		assert.match(stranger, /does not look like an MCP server/)
		assert.match(stranger, /headers were not sent/)

		await page.unroute('http://mcp.example.com/**')

		/* 3. The endpoint answers like an MCP server: a JSON 401 is a server asking for a
		 *    credential, which is what the headers are for. Only now do they travel. */
		await ctx.open({ settings: settingsWith(server.endpoint), dbName: 'lbai-63-reached' })

		const reached = []
		await page.route('http://mcp.example.com/**', async (route) => {
			const request = route.request()
			reached.push({
				url: request.url(),
				method: request.method(),
				authorization: (await request.allHeaders()).authorization,
			})

			if (request.method() === 'OPTIONS') {
				await route.fulfill({ status: 204, headers: CORS })
				return
			}
			// The probe and the session get the same challenge, so this stops at credentials
			// rather than pretending to be a working server.
			await route.fulfill({
				status: 401,
				headers: { ...CORS, 'content-type': 'application/json' },
				body: JSON.stringify({ error: 'Unauthorized' }),
			})
		})

		const afterGate = await runTurn(page)
		assert.match(afterGate, /rejected the credentials/)
		assert.doesNotMatch(afterGate, /does not look like an MCP server/)

		const probe = reached.find((entry) => entry.method === 'GET')
		const attempt = reached.find((entry) => entry.method === 'POST')
		assert.ok(probe, JSON.stringify(reached))
		assert.equal(probe.authorization, undefined, 'the probe is sent before the headers exist')
		assert.ok(attempt, JSON.stringify(reached))
		assert.equal(attempt.authorization, `Bearer ${HEADERS.Authorization.split(' ')[1]}`)
	} finally {
		await server.close()
	}
}
