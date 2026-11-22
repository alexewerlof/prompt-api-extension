import { librarySegments } from '../../core/fs/library'
import { PAGE_LIBRARY } from '../../core/fs/locations'
import type { ProviderEntry } from '../../core/fs/types'
import { treeEntries } from '../../vfs/tree'
import { pageFileEntry } from '../../vfs/var/chats/pages/entry'
import { allPages } from '../database'

/**
 * The shared page library: every capture any chat holds, one file each, nested by address.
 *
 * The path is the one the chat uses without its `pages` directory, so `example.com/pricing-…md`
 * reads the same in both trees and a document's identity never depends on which chat found it.
 * Two chats that captured one page in the same second hold the same path, which is one file.
 *
 * The documents themselves belong to the chats, so the code that renders one lives in
 * `src/vfs/var/chats/pages/`; this module only lists them under the second root.
 */
export async function pagesEntries(dir: string): Promise<ProviderEntry[]> {
	if (dir !== PAGE_LIBRARY && !dir.startsWith(`${PAGE_LIBRARY}/`)) return []
	const pages = (await allPages()).filter((page) => page.kind !== 'paste')
	return treeEntries(
		pages.map((page) => ({ segments: librarySegments(page), file: pageFileEntry(page) })),
		dir.slice(PAGE_LIBRARY.length).split('/').filter(Boolean),
	)
}
