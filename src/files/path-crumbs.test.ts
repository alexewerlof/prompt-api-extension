import { describe, expect, it } from 'vitest'
import { normalizePath } from '../core/fs/path'
import { pathCrumbs } from './path-crumbs'

/** The row the heading draws: a slash before each name, then the names. */
function row(path: string): string {
	return pathCrumbs(path)
		.map((crumb) => `/${crumb.name}`)
		.join('')
}

describe('pathCrumbs', () => {
	it('has no crumbs at the root, so the row is the bare slash', () => {
		expect(pathCrumbs('/')).toEqual([])
		expect(row('/')).toBe('')
	})

	it('names each folder without a slash of its own', () => {
		// The slashes are the view's punctuation, so no name may carry one: a name is the link.
		expect(pathCrumbs('/etc/passwd').map((crumb) => crumb.name)).toEqual(['etc', 'passwd'])
	})

	it('gives each folder the path that ends at it, not its own name', () => {
		const crumbs = pathCrumbs('/etc/something/more')
		expect(crumbs.map((crumb) => crumb.path)).toEqual(['/etc', '/etc/something', '/etc/something/more'])
	})

	it('marks only the last folder as the one on screen', () => {
		const crumbs = pathCrumbs('/etc/something/more')
		expect(crumbs.map((crumb) => crumb.current)).toEqual([false, false, true])
		expect(crumbs.filter((crumb) => crumb.current)).toHaveLength(1)
	})

	it('draws back into the path it came from', () => {
		for (const path of ['/', '/etc', '/home/user/.local/share']) {
			expect(row(path)).toBe(normalizePath(path) === '/' ? '' : normalizePath(path))
		}
	})

	it('normalises before splitting, so a trailing slash is not a folder of its own', () => {
		for (const path of ['/etc/', '/etc//passwd/../', '/./etc']) {
			expect(pathCrumbs(path).map((crumb) => crumb.name)).toEqual(
				normalizePath(path)
					.slice(1)
					.split('/')
					.filter((name) => name !== ''),
			)
			expect(pathCrumbs(path).at(-1)?.current).toBe(true)
		}
	})
})
