import { FONT_SIZE_SCALES } from './settings'
import type { AppSettings } from './types'

/**
 * Appearance is a document-level concern: the theme is a `data-theme` attribute on `<html>` and
 * the text size is the `--text-scale` token, so every surface (panel, Settings, the Markdown
 * view, the file explorer and the UI gallery) picks up one change with no code of its own.
 *
 * It is a pure function of the two settings it reads so the gallery can drive it without a
 * store, and it is the only place either is written.
 */
export function applyAppearance(root: HTMLElement, ui: AppSettings['ui']): void {
	if (ui.theme === 'system') root.removeAttribute('data-theme')
	else root.setAttribute('data-theme', ui.theme)
	root.style.setProperty('--text-scale', String(FONT_SIZE_SCALES[ui.fontSize]))
}
