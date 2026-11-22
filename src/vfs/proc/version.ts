import { SYSTEM_NAME } from '../../core/fs/system'

/**
 * `/proc/version` — who this is, what version, on what.
 *
 * In the shape `/proc/version` has, and read for the same reason: a bug report that names the
 * build and the browser is already half a diagnosis.
 */

/** What the file can state: the build's version, the browser and the platform. */
export interface VersionFacts {
	extension: string
	browser: string
	platform: string
}

export function renderVersion(versions: VersionFacts | undefined): string {
	if (!versions) return `${SYSTEM_NAME} (version not reported)\n`
	return `${SYSTEM_NAME} ${versions.extension} on ${versions.browser}, ${versions.platform}\n`
}
