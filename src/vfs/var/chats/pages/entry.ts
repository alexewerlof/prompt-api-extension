import type { ProviderEntry } from '../../../../core/fs/types'
import type { PageSnapshot } from '../../../../core/types'
import { renderPageDocument } from './document'

/**
 * What every attachment file has, whatever it is named: its mode, its date, its size and its text.
 *
 * Shared by a chat's `pages/` and by the library, because a capture and a paste are one record
 * either way. The record's own `totalChars` is the size, so `ls -l` is honest without rendering
 * the document — which is what makes listing a chat with fifty captures cost one query.
 */
export function pageFileEntry(page: PageSnapshot): Omit<ProviderEntry, 'name' | 'kind'> {
	return {
		mode: 0o440,
		at: page.capturedAt,
		// The record's own size; the frontmatter adds a line or two on top.
		size: page.totalChars,
		read: async () => renderPageDocument(page),
	}
}
