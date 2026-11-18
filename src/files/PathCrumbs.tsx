import { Fragment } from 'react'
import { pathCrumbs } from './path-crumbs'

/**
 * The path of the pane below it, with a link for every folder above the one on screen.
 *
 * Drawn as the path itself — `/home/user/.local` — rather than as a row of names separated by
 * chevrons, so the heading states the address it belongs to and the names in it are the way back
 * up. **The slashes are punctuation, not targets**: each one is the same width for every folder,
 * and the name beside it already means "go to that folder", so an underline on the name is a
 * clearer signal than a hit area the width of a slash.
 *
 * The folder on screen is the last name and is text, because there is nowhere to go. It is also
 * the one part of the row that never shrinks: a deep path gives up its ancestors, not the place
 * being looked at.
 *
 * It lives in the pane heading rather than in the bar: the path belongs to what it names, the bar
 * is about the page, and a bar breadcrumb duplicates the pane it sits above.
 */
export function PathCrumbs({ path, onNavigate }: { path: string; onNavigate: (path: string) => void }) {
	const crumbs = pathCrumbs(path)
	return (
		<nav className="path-crumbs" aria-label="Current directory">
			{crumbs.length === 0 ? (
				<span className="path-crumbs__sep">/</span>
			) : (
				crumbs.map((crumb) => (
					<Fragment key={crumb.path}>
						<span className="path-crumbs__sep">/</span>
						{crumb.current ? (
							<span className="path-crumbs__current" aria-current="page" title={crumb.path}>
								{crumb.name}
							</span>
						) : (
							<button
								type="button"
								className="path-crumbs__link"
								title={`Open ${crumb.path}`}
								onClick={() => onNavigate(crumb.path)}
							>
								{crumb.name}
							</button>
						)}
					</Fragment>
				))
			)}
		</nav>
	)
}
