import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
	root,
	base: './',
	// Tailwind only exists to style Streamdown's markup (see src/app/tailwind.css). The
	// service worker is built from vite.sw.config.ts and must stay free of it.
	plugins: [react(), tailwindcss()],
	build: {
		outDir: 'dist',
		// The dist directory is a document-portal grant for Flatpak browsers: never
		// delete the directory itself, only its contents (handled in scripts/build.js).
		emptyOutDir: false,
		target: 'es2022',
		sourcemap: true,
		minify: true,
		rollupOptions: {
			input: {
				'side-panel': fileURLToPath(new URL('side-panel.html', import.meta.url)),
				settings: fileURLToPath(new URL('settings.html', import.meta.url)),
				'markdown-view': fileURLToPath(new URL('markdown-view.html', import.meta.url)),
				files: fileURLToPath(new URL('files.html', import.meta.url)),
				// The run host: loaded by `chrome.offscreen`, so it is a page with no surface. It is
				// registered here because this is the one list of pages the build knows.
				harness: fileURLToPath(new URL('harness.html', import.meta.url)),
				// The component gallery: deployed and unlinked, so the look of the kit can be
				// inspected in a browser instead of in the built extension (see src/ui/AGENTS.md).
				ui: fileURLToPath(new URL('ui.html', import.meta.url)),
			},
			output: {
				entryFileNames: 'assets/[name]-[hash].js',
				chunkFileNames: 'assets/[name]-[hash].js',
				assetFileNames: 'assets/[name]-[hash][extname]',
			},
		},
	},
})
