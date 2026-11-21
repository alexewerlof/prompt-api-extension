import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { extractorPlugin } from './scripts/extract-source.js'

const root = fileURLToPath(new URL('.', import.meta.url))

/**
 * The MV3 service worker is built on its own so it stays small (no React, no AI SDK)
 * and is emitted as a single ESM file that `manifest.background.service_worker` can point at.
 *
 * `extractorPlugin` supplies `virtual:lbai-extractor` and `virtual:lbai-live`: both are
 * authored as modules and assembled into one self-contained function each, because
 * `executeScript({ func })` serializes the function and a module-scope helper would not
 * travel with it.
 */
export default defineConfig({
	root,
	plugins: [extractorPlugin()],
	build: {
		outDir: 'dist',
		emptyOutDir: false,
		target: 'es2022',
		sourcemap: true,
		minify: true,
		lib: {
			entry: fileURLToPath(new URL('src/browser/background.ts', import.meta.url)),
			formats: ['es'],
			fileName: () => 'background.js',
		},
		rollupOptions: {
			output: {
				inlineDynamicImports: true,
			},
		},
	},
})
