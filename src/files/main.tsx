import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/kit/index.css'
import './files.css'
import './terminal.css'
import { FilesApp } from './FilesApp'
import { initSettings } from '../state/settings'
import { initExplorerFilesystem } from '../state/fs/explorer-bind'
import { parseFilesHash } from '../core/files-route'
import { resolveFilesRoute } from './route'

/**
 * The tree is built before the first render, not after it.
 *
 * Every pane opens with a listing, so a page that painted first would show "No such file or
 * directory" for the root and then correct itself — a diagnostic tool that lies for one frame
 * is worse than one that takes a moment. Settings load first because `/etc` is rendered from
 * that document, and the open chat is bound because `/var/chats` and `/proc` are rendered from it.
 *
 * The URL's route is resolved here too, for the same reason: a link to `#/etc/passwd` has to
 * open on that file, not on the root and then jump.
 */
async function start(): Promise<void> {
	await initSettings()
	await initExplorerFilesystem()
	const container = document.getElementById('root')
	if (!container) return
	const path = parseFilesHash(window.location.hash)
	const initialRoute = await resolveFilesRoute(path)
	createRoot(container).render(
		<StrictMode>
			<FilesApp initialRoute={initialRoute} initialPath={path} />
		</StrictMode>,
	)
}

void start()
