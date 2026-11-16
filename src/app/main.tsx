import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Tailwind first: its theme layer defines the same `--radius-*` / `--text-*` properties
// as tokens.css, and the unlayered tokens must win (see tailwind.css).
import './tailwind.css'
import '../styles/tokens.css'
import '../styles/base.css'
// Everything the panel shares with the other surfaces, before the panel's own layout.
import '../styles/kit/index.css'
import './app.css'
// Last, because the rendered markdown outranks the panel's own element defaults. It is
// shared with the Markdown view, which is why it lives outside this folder.
import '../styles/markdown.css'
import { App } from './App'
import { bootstrap } from '../state/bootstrap'

const container = document.getElementById('root')
if (container) {
	createRoot(container).render(
		<StrictMode>
			<App />
		</StrictMode>,
	)
}

void bootstrap()
