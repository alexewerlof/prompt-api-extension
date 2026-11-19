import { getManifest } from '../platform/chrome'
import { createSessionStore, STORAGE_KEYS } from '../platform/storage'
import { readMeta, writeMeta } from './db/kv'

/**
 * The two moments `/proc` cannot ask Chrome for.
 *
 * A browser page can read neither the date this build was installed nor the time the browser
 * started, so both are written down once and read back: the install stamp when a version first
 * runs, the session stamp on the browser's own `runtime.onStartup`. Neither is a guess — a stamp
 * that was never written stays `0`, and a rendered file with no time says so rather than
 * claiming it changed when it was read.
 *
 * The install stamp is durable data and lives in the database's `meta`; the session stamp is a
 * fact about this browser run, so it stays in `chrome.storage.session`, which is emptied when
 * the browser closes.
 */

/** Which build arrived, and when. A version change re-stamps, which is what a shipped file's time means. */
export interface InstallStamp {
	version: string
	at: number
}

/** The `meta` key the install stamp is written under. */
const INSTALL_KEY = 'install'

/** The session stamp is never durable, so it keeps the session area and its own key. */
const session = createSessionStore()

/**
 * The moment the running build first ran, kept across restarts.
 *
 * Called from `runtime.onInstalled` and from the first `/proc` read, so a profile that predates
 * this file gets a stamp on the build that added it instead of `-` for ever. Every writer after
 * the first one for a version is a no-op, so the two callers cannot disagree.
 */
export async function ensureInstallStamp(): Promise<InstallStamp> {
	const version = getManifest().version
	const stored = await readMeta<InstallStamp>(INSTALL_KEY)
	if (stored && stored.version === version && stored.at > 0) return stored
	const stamp: InstallStamp = { version, at: Date.now() }
	await writeMeta(INSTALL_KEY, stamp)
	return stamp
}

/**
 * The moment this browser session started, recorded once.
 *
 * Only `runtime.onStartup` writes it: the worker's own start is not the browser's, and a stamp
 * taken from a later run would claim the browser is younger than it is. `chrome.storage.session`
 * is what makes "once per session" true — the area is emptied when the browser closes.
 */
export async function recordSessionStart(): Promise<number> {
	const stored = await session.get<number>(STORAGE_KEYS.sessionStart, 0)
	if (stored > 0) return stored
	const at = Date.now()
	await session.set(STORAGE_KEYS.sessionStart, at)
	return at
}

/** What `/proc/version` and `/proc/cpuinfo` are dated. `0` means unknown. */
export interface BootStamps {
	installedAt: number
	startedAt: number
}

/**
 * Read both stamps. The install stamp is written if this build has none yet; the session stamp
 * is never written here, because a reader cannot know when the browser started.
 */
export async function readBootStamps(): Promise<BootStamps> {
	const install = await ensureInstallStamp()
	const startedAt = await session.get<number>(STORAGE_KEYS.sessionStart, 0)
	return { installedAt: install.at, startedAt }
}
