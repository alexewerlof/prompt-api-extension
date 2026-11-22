// @vitest-environment node

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The architecture document, kept true by the test suite.
 *
 * Two failure modes are worth catching mechanically, because both are invisible in review: a
 * path in the document that no longer exists (a rename leaves prose pointing at nothing), and a
 * `.packageignore` line that reads like four patterns but is one glob — which is how
 * `ARCHITECTURE.md`, `AGENTS.md`, `README.md` and `ontology.yml` came to be shippable.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

const architecture = read('ARCHITECTURE.md')
const agentsGuide = read('AGENTS.md')
const packageIgnore = read('.packageignore')

describe('ARCHITECTURE.md', () => {
	it('exists and states the invariants it is the home of', () => {
		expect(architecture.length).toBeGreaterThan(2000)
		expect(architecture).toMatch(/^# Architecture$/m)
		const invariants = architecture.split(/^## 13\. Invariants$/m)[1]?.split(/^## 14\./m)[0] ?? ''
		const numbered = invariants.match(/^\d+\. /gm) ?? []
		expect(numbered.length).toBeGreaterThanOrEqual(10)
	})

	it('names only paths that exist', () => {
		// `src/*/AGENTS.md` is a pattern rather than a path, so tokens carrying a wildcard are
		// skipped; everything else is a claim the tree has to keep.
		const paths = (architecture.match(/src\/[A-Za-z0-9_./-]+/g) ?? []).filter((path) => !path.includes('*'))
		expect(paths.length).toBeGreaterThan(5)
		const missing = paths.filter((path) => !existsSync(`${root}/${path.replace(/\/+$/, '')}`))
		expect(missing).toEqual([])
	})

	it('is what the agent guide points at for the reasoning', () => {
		expect(agentsGuide).toContain('ARCHITECTURE.md')
	})

	it('keeps one decision per topic, so no section contradicts another', () => {
		// Two windows on one chat was allowed, then reversed. A surviving "live copy" or "two views"
		// in the body would mean half the document still argues the old way — the exact failure a
		// long document has when a decision changes.
		expect(architecture).toMatch(/### One chat, one window/)
		expect(architecture).not.toMatch(/Two live views of one run/)
		expect(architecture).not.toMatch(/two windows see the same answer/)
		// And the reversal is recorded where a reader looks for it: among the rejected options.
		const rejected = architecture.split(/^## 14\. Alternatives considered and rejected$/m)[1] ?? ''
		expect(rejected).toMatch(/Two live views of one chat/)
	})

	it('describes the upgrade the code actually performs', () => {
		// Invariant 1 used to promise a rebuild on every version bump; the upgrade is additive now,
		// and a document that says otherwise is worse than no document.
		expect(architecture).not.toMatch(/An older database is rebuilt\. \*/)
		expect(architecture).toMatch(/a schema change is additive and keeps every row/)
	})
})

describe('.packageignore', () => {
	it('excludes the documentation as separate patterns', () => {
		// `scripts/package.js` maps one *line* to one glob, so `a.md b.md` is a single pattern that
		// matches neither. Each of these has to be a line of its own.
		const patterns = packageIgnore
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line.length > 0 && !line.startsWith('#'))
		for (const name of ['ARCHITECTURE.md', 'AGENTS.md', 'CLAUDE.md', 'README.md', 'ontology.yml']) {
			expect(patterns, `${name} needs a line of its own`).toContain(name)
		}
	})

	it('keeps source maps out of the submitted zip', () => {
		expect(packageIgnore.split('\n').map((line) => line.trim())).toContain('*.map')
	})
})
