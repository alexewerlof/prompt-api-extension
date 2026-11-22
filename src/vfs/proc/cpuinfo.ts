/**
 * `/proc/cpuinfo` — what a browser page may know about the machine.
 *
 * In the shape `/proc/cpuinfo` has: one block per logical processor, `key : value`. The values are
 * `navigator.hardwareConcurrency` and the platform from the user agent, and nothing else: vendor,
 * clock speed and cache size are not exposed to an extension at all, so they are left out rather
 * than invented.
 */

/** The facts `/proc/cpuinfo` is allowed to state. */
export interface CpuFacts {
	/** `navigator.hardwareConcurrency`; a browser may report none. */
	hardwareConcurrency?: number
	/** The platform from the user agent, or `unknown`. */
	platform: string
}

/**
 * The file's body.
 *
 * The trailing note is deliberate: `cpu MHz` and `cache size` are absent rather than guessed, and
 * saying so once stops a reader concluding the file is broken.
 */
export function renderCpuinfo(facts: CpuFacts): string {
	const cores = Math.max(1, Math.min(facts.hardwareConcurrency ?? 1, 64))
	const lines: string[] = []
	for (let index = 0; index < cores; index += 1) {
		lines.push(`processor\t: ${index}`)
		lines.push(`model name\t: ${facts.platform}`)
		lines.push(`cpu cores\t: ${cores}`)
		lines.push('')
	}
	lines.push('# A browser page can see the core count and the platform, and nothing else.')
	lines.push('# Vendor, clock speed and cache size are not exposed, so they are left out rather')
	lines.push('# than guessed.')
	return `${lines.join('\n')}\n`
}
