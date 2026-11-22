import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withManifest } from './harness-manifest.js'

/**
 * `dist/` exactly as the build wrote it — a static server with no build behind it.
 *
 * Two jobs, neither of which is the editing loop (that is `npm run dev`, which serves the source
 * with Fast Refresh and writes nothing):
 *
 * - the e2e harness: `dev/e2e/run.mjs` spawns this file with `PORT=0` and learns the port from
 *   the `Harness server:` banner below, so that line is a contract and not a message;
 * - a look at the real artefact: hashed assets, the built manifest, the minified bundle.
 *
 * It is deliberately not `vite preview`: a page that no longer exists must 404 here, because a
 * scenario has to fail on the missing file, while a preview server answers it with `index.html`
 * and the failure surfaces somewhere else.
 */
const distDir = fileURLToPath(new URL('../dist/', import.meta.url))
/**
 * 4173 for a hand-run server; `0` (the test runner's) asks the OS for a free port, so a suite
 * can never collide with a `npm run serve` someone left open.
 */
const requestedPort = Number(process.env.PORT ?? 4173)

const contentTypes = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.wasm': 'application/wasm',
	'.map': 'application/json; charset=utf-8',
}

/** Resolve a URL path inside dist/ while refusing to escape it. */
function safePath(urlPath) {
	const clean = normalize(decodeURIComponent(urlPath.split('?')[0])).replace(/^(\.\.[/\\])+/, '')
	return resolve(distDir, `.${clean.startsWith('/') ? clean : `/${clean}`}`)
}

/** The build's own manifest, for the web harness (see `harness-manifest.js`). */
const manifestFile = join(distDir, 'manifest.json')

const server = createServer((request, response) => {
	const pathname = request.url ?? '/'
	let filePath = safePath(pathname)

	if (existsSync(filePath) && statSync(filePath).isDirectory()) {
		filePath = join(filePath, 'index.html')
	}
	if (!existsSync(filePath) && !extname(filePath)) {
		filePath = `${filePath}.html`
	}
	if (!existsSync(filePath)) {
		response.writeHead(404, { 'Content-Type': 'text/plain' })
		response.end('Not found')
		return
	}

	const ext = extname(filePath)
	const type = contentTypes[ext] ?? 'application/octet-stream'
	response.writeHead(200, {
		'Content-Type': type,
		'Cache-Control': 'no-store',
		'Access-Control-Allow-Origin': '*',
	})

	if (ext === '.html') {
		response.end(withManifest(readFileSync(filePath, 'utf8'), manifestFile))
		return
	}
	createReadStream(filePath).pipe(response)
})

/**
 * Announce the port that was actually bound, not the one that was asked for.
 *
 * With `PORT=0` the two differ: the OS picks the port, and the test runner learns it from this
 * line. The "Harness server" prefix is what it waits for, so it must stay.
 */
server.listen(requestedPort, '127.0.0.1', () => {
	const address = server.address()
	const port = typeof address === 'object' && address ? address.port : requestedPort
	console.log(`Harness server: http://localhost:${port}/side-panel.html`)
	// The component gallery, as this build shipped it. The fast visual loop is `npm run dev`,
	// which serves the same page with hot reload.
	console.log(`Component gallery: http://localhost:${port}/ui.html`)
})

/** A busy port is a normal mistake, not a crash: say which one and how to move off it. */
server.on('error', (error) => {
	if (error.code === 'EADDRINUSE') {
		console.error(
			`Port ${requestedPort} is in use. Another server is already running: ` +
				`stop it, or start this one on another port with PORT=4186 npm run serve.`,
		)
		process.exit(1)
	}
	throw error
})
