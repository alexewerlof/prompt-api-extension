import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/kit/index.css'
import './settings.css'
import { SettingsApp } from './SettingsApp'
import { initSettings } from '../state/settings'

const container = document.getElementById('root')
if (container) {
	createRoot(container).render(
		<StrictMode>
			<SettingsApp />
		</StrictMode>,
	)
}

void initSettings()
