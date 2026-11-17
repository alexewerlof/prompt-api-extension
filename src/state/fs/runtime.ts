import { formatBytes } from '../../core/util'
import { getManifest } from '../../platform/chrome'
import { readBootStamps } from '../../platform/boot'
import { storageEstimate } from '../database'

/**
 * What `/proc/mounts`, `/proc/version` and `/proc/cpuinfo` report.
 *
 * Kept in one place because they are all "what the browser will tell a page", and none of them
 * may cost a permission: `navigator.storage`, `navigator.userAgent` and
 * `navigator.hardwareConcurrency` are available to any page, `getManifest` is already loaded, and
 * nothing here touches `chrome.tabs`.
 *
 * Storage is formatted here rather than in the provider so the provider stays a string renderer,
 * and every stored mount can show the same shared figures.
 */
export interface RuntimeFacts {
	storage?: { used: string; available: string }
	versions?: { extension: string; browser: string; platform: string }
	hardwareConcurrency?: number
	/** When this build first ran, for `/proc/version` and the shipped files. `0` when unknown. */
	installedAt?: number
	/** When the browser session started, for `/proc/cpuinfo`. `0` when the worker never saw the start. */
	startedAt?: number
}

/** A coarse browser name and version from the user agent: enough to name a bug report. */
function describeBrowser(userAgent: string): string {
	const edge = userAgent.match(/Edg\/([\d.]+)/)
	if (edge) return `Edge ${edge[1]}`
	const chrome = userAgent.match(/Chrom(?:e|ium)\/([\d.]+)/)
	if (chrome) return `Chrome ${chrome[1]}`
	const firefox = userAgent.match(/Firefox\/([\d.]+)/)
	if (firefox) return `Firefox ${firefox[1]}`
	return 'an unknown browser'
}

/** The platform the page is running on, from the user agent's `(...)` group. */
function describePlatform(userAgent: string): string {
	if (/Windows/i.test(userAgent)) return 'Windows'
	if (/Android/i.test(userAgent)) return 'Android'
	if (/CrOS/i.test(userAgent)) return 'ChromeOS'
	if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iOS'
	if (/Mac OS X|Macintosh/i.test(userAgent)) return 'macOS'
	if (/Linux/i.test(userAgent)) return 'Linux'
	return 'an unknown platform'
}

/**
 * Read the facts once, at boot and after each conversation switch.
 *
 * `navigator` is absent under test, and the browser probes below are all optional, so every one
 * of them degrades to "unknown" rather than throwing: a diagnostic file that cannot be read is
 * worse than one that says it does not know.
 */
export async function readRuntimeFacts(): Promise<RuntimeFacts> {
	const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent
	const estimate = await storageEstimate()
	const boot = await readBootStamps()
	const facts: RuntimeFacts = {
		versions: {
			extension: getManifest().version,
			browser: describeBrowser(userAgent),
			platform: describePlatform(userAgent),
		},
		installedAt: boot.installedAt,
		startedAt: boot.startedAt,
	}
	if (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number') {
		facts.hardwareConcurrency = navigator.hardwareConcurrency
	}
	if (estimate && estimate.quota > 0) {
		facts.storage = {
			used: formatBytes(estimate.usage),
			available: formatBytes(Math.max(0, estimate.quota - estimate.usage)),
		}
	}
	return facts
}
