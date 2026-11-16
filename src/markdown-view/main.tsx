import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Same order as the side panel: Tailwind's theme layer must lose to the app's tokens,
// and the rendered markdown follows the app's own element defaults.
import '../app/tailwind.css'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/kit/index.css'
import '../styles/markdown.css'
import './markdown-view.css'
import { MarkdownView } from './MarkdownView'
import { parseMarkdownTabId } from '../core/markdown-view'
import { initSettings } from '../state/settings'

const container = document.getElementById('root')
if (container) {
	createRoot(container).render(
		<StrictMode>
			<MarkdownView tabId={parseMarkdownTabId(window.location.search)} />
		</StrictMode>,
	)
}

// The theme and the text size are the user's settings, applied exactly as the panel does.
void initSettings()
