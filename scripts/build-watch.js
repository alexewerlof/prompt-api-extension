import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url))
const swConfigFile = fileURLToPath(new URL('../vite.sw.config.ts', import.meta.url))

/**
 * Watch mode: rebuilding the panel and the service worker into `dist/` on every change.
 *
 * This is the loop for an extension loaded from `dist/` (reload it in `chrome://extensions`
 * to pick a change up). Looking at the pages in a browser is `npm run dev`, which serves the
 * source with hot reload and writes nothing.
 */
await Promise.all([
	build({ configFile, build: { watch: {} } }),
	build({ configFile: swConfigFile, build: { watch: {} } }),
])

console.log('Watching for changes. Reload the extension in chrome://extensions to pick them up.')
