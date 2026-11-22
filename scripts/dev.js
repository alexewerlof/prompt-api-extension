import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { harnessManifestPlugin } from './harness-manifest.js'

const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url))
/** `public/manifest.json`, not `dist/`: a dev server is started before any build exists. */
const manifestFile = fileURLToPath(new URL('../public/manifest.json', import.meta.url))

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
 * The page is the same page `scripts/serve.js` hands out from a build: no `chrome.*`, so page
 * capture is unavailable and the panel says so. An extension loaded from `dist/` is
 * `npm run build` for one build and `npm run build:watch` to keep it current.
 */
const server = await createServer({
	configFile,
	// The web harness has no `chrome` to ask for the manifest (see harness-manifest.js).
	plugins: [harnessManifestPlugin(manifestFile)],
	server: { port: requestedPort, host: '127.0.0.1' },
})
await server.listen()

/** Announce the port that was actually bound, because Vite moves off a busy one on its own. */
const address = server.httpServer?.address()
const port = typeof address === 'object' && address ? address.port : requestedPort
console.log(`Dev server: http://localhost:${port}/side-panel.html`)
// The component gallery: every shell and every kit component on one page, no model and no
// state — the page `npm run serve` offers, with hot reload behind it.
console.log(`Component gallery: http://localhost:${port}/ui.html`)
console.log('Serving the source: dist/ is untouched. Rebuild it with npm run build.')
