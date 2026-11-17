import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/kit/index.css'
import './terminal.css'
import { TerminalApp } from './TerminalApp'
import { initSettings } from '../state/settings'
import { initExplorerFilesystem } from '../state/fs/explorer-bind'

/**
 * The tree exists before the first command is typed.
 *
 * Same order as the file explorer (`src/files/main.tsx`): settings first, because `/etc` is
 * rendered from that document, then the tree and the open chat, because `/var/chats` and `/proc`
 * are rendered from those. A terminal that printed "No such file or directory" for `/` on its
 * first keystroke would be a diagnostic tool telling a lie.
 */
async function start(): Promise<void> {
	await initSettings()
	await initExplorerFilesystem()
	const container = document.getElementById('root')
	if (!container) return
	createRoot(container).render(
		<StrictMode>
			<TerminalApp />
		</StrictMode>,
	)
}

void start()
