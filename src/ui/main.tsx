import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Same order as the side panel: Tailwind's theme layer must lose to the app's tokens.
import '../app/tailwind.css'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/kit/index.css'
// All five surfaces at once, on purpose: a surface rule that is not scoped to its own page
// shows up as damage somewhere in the gallery, which is the scoping test.
import '../app/app.css'
import '../settings/settings.css'
import '../files/files.css'
import '../files/terminal.css'
import '../styles/markdown.css'
import '../markdown-view/markdown-view.css'
import './ui.css'
import { UiApp } from './UiApp'

const container = document.getElementById('root')
if (container) {
	createRoot(container).render(
		<StrictMode>
			<UiApp />
		</StrictMode>,
	)
}
