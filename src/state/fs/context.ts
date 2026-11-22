import type { TabEntry } from '../../vfs/proc/tabs'

/**
 * The facts a mount renders that no store holds.
 *
 * A provider renders files from the database, from the bundle — and from the browser: the chat
 * on screen, the open tabs, the version that shipped and the moment the session started. None of
 * those is a row, and asking for them per listing would cost a `navigator` probe on every `ls`,
 * so `bind.ts` pushes them here once and each mount's wiring reads them.
 *
 * This lives apart from the projections (`src/state/fs/providers.ts` and the per-mount files it
 * dispatches to) because a mount's wiring needs the context without needing the directory:
 * importing the dispatcher from a reader of one mount would make every mount depend on all of
 * them.
 */
export interface FilesystemContext {
	/** The chat the panel is showing. Its directory is the working directory. */
	conversationId?: string
	/** Every open tab, metadata only, for `/proc/tabs`. */
	tabs?: ReadonlyArray<TabEntry>
	/** What `/proc/version` and `/proc/cpuinfo` report. */
	versions?: { extension: string; browser: string; platform: string }
	/** Logical cores, for `/proc/cpuinfo`. A browser may report none. */
	hardwareConcurrency?: number
	/** When this build first ran: the age of every file that ships with it. `0` when unknown. */
	installedAt?: number
	/** When the browser session started, for `/proc/cpuinfo`. `0` when the worker never saw it. */
	startedAt?: number
}

let context: FilesystemContext = {}

export function setFilesystemContext(next: FilesystemContext): void {
	context = next
}

export function filesystemContext(): FilesystemContext {
	return context
}

/**
 * Re-exported so a caller reads the tab shape from one place, whichever side of the layer
 * boundary it is on. The record itself is `/proc`'s, so it lives with that mount.
 */
export type { TabEntry, TabStatus } from '../../vfs/proc/tabs'
