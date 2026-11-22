import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { harnessManifestPlugin } from './harness-manifest.js'
import { devSandboxConfig, devSandboxPlugin } from './dev-sandbox.js'
import { readDevEnv } from './dev-env.js'

const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url))
/** `public/manifest.json`, not `dist/`: a dev server is started before any build exists. */
const manifestFile = fileURLToPath(new URL('../public/manifest.json', import.meta.url))
const root = fileURLToPath(new URL('..', import.meta.url))

/**
 * `.env`, `.env.local`, `.env.development[.local]`, then anything already exported — the one
 * place the dev loop gets a real endpoint and a key from (see dev-env.js). The plugin re-reads it
 * per page, so Vite's own restart on a `.env` edit already applies the new values; this copy is
 * only what the banner below reports.
 */
const env = readDevEnv(root)
const sandbox = devSandboxConfig(env)

/**
 * 4173, the same address `npm run serve` uses so a bookmark works with either. `PORT=0` asks
 * the OS for a free port and `PORT=4186` pins another, exactly as the static server does.
 */
const requestedPort = Number(process.env.PORT ?? 4173)

/**
 * The dev server: the panel, Settings, the explorer, the Markdown view and the gallery as
 * **source**, transformed on request, with React Fast Refresh — an edit reaches the browser
 * without a build and without a reload. This is the loop for the transcript, the composer and
 * the shell; the extension is not involved and `dist/` is not touched.
 *
 * With the sandbox on (the default) the page also has a tab to read, so a page can be added and
 * the model's tool calls watched. `LB_AI_SANDBOX=0` serves the shipped "no extension" page
 * instead. An extension loaded from `dist/` is `npm run build` for one build and
 * `npm run build:watch` to keep it current.
 */
const server = await createServer({
	configFile,
	// The web harness has no `chrome` to ask for the manifest (see harness-manifest.js), and the
	// sandbox is what gives it a tab to read (see dev-sandbox.js). Both are serve-only.
	plugins: [harnessManifestPlugin(manifestFile), devSandboxPlugin(root)],
	server: {
		port: requestedPort,
		host: '127.0.0.1',
		watch: {
			// `dist/` is a build output, and `npm run e2e` / `npm run package` rebuild it while a
			// dev server may be open beside them. Watching it meant every such build reloaded the
			// page being developed — visible in the log as one `dist/*.html` reload per entry.
			ignored: ['**/dist/**'],
		},
	},
})
await server.listen()

/** Announce the port that was actually bound, because Vite moves off a busy one on its own. */
const address = server.httpServer?.address()
const port = typeof address === 'object' && address ? address.port : requestedPort
console.log(`Dev server: http://localhost:${port}/side-panel.html`)
// The component gallery: every shell and every kit component on one page, no model and no
// state — the page `npm run serve` offers, with hot reload behind it.
console.log(`Component gallery: http://localhost:${port}/ui.html`)
/**
 * What the loop got, never the key itself: a credential printed to a terminal that may be
 * captured or shared is the one thing this line must not do.
 */
if (env.LB_AI_SANDBOX === '0') {
	console.log('Sandbox: off (LB_AI_SANDBOX=0) — page capture is unavailable, as in the shipped page.')
} else if (sandbox.endpoint) {
	const key = sandbox.apiKey ? 'key set' : 'no key'
	console.log(`Sandbox: on · model ${sandbox.model ?? '(pick one in Settings)'} · ${key}`)
} else {
	console.log('Sandbox: on · no endpoint in .env — set one in Settings.')
}
console.log('The sandbox is dev-only: it is never in dist/. Serving the source. Rebuild with npm run build.')
