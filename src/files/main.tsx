import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/kit/index.css'
import './files.css'
import { FilesApp } from './FilesApp'
import { initSettings } from '../state/settings'
import { initExplorerFilesystem } from '../state/fs/explorer-bind'

/**
 * The tree is built before the first render, not after it.
 *
 * Every pane opens with a listing, so a page that painted first would show "No such file or
 * directory" for the root and then correct itself — a diagnostic tool that lies for one frame
 * is worse than one that takes a moment. Settings load first because `/etc` is rendered from
 * that document, and the open chat is bound because `/var/chats` and `/proc` are rendered from it.
 */
async function start(): Promise<void> {
	await initSettings()
	await initExplorerFilesystem()
	const container = document.getElementById('root')
	if (!container) return
	createRoot(container).render(
		<StrictMode>
			<FilesApp />
		</StrictMode>,
	)
}

void start()
