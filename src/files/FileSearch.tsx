import { Search } from 'lucide-react'
import { basename, ROOT } from '../core/fs/path'

interface FileSearchProps {
	/** The directory the search runs in: the one the tree is showing. */
	scope: string
	value: string
	onChange: (value: string) => void
}

/**
 * The search box in the explorer's bar.
 *
 * It searches **inside** the directory the tree is showing, which is why the placeholder names
 * that directory: a box above three panes could otherwise be read as searching the whole tree,
 * and a user who scoped the tree to `~/.local/share` would get hits from `/proc`. The wording
 * lives here rather than in the page because it is the only place that knows what the scope is.
 */
export function FileSearch({ scope, value, onChange }: FileSearchProps) {
	const label = scope === ROOT ? 'Search the tree' : `Search in ${basename(scope)}`
	return (
		<div className="files__search" role="search">
			<Search size={14} className="files__search-icon" aria-hidden="true" />
			<input
				className="input input--compact files__search-input"
				type="search"
				value={value}
				placeholder={label}
				aria-label={`${label}, recursively. * matches any run of characters and ? exactly one.`}
				title={`${label}, and everything under it. * matches any run of characters and ? exactly one.`}
				autoComplete="off"
				spellCheck={false}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					// Escape empties the box first: that is the undo a search box owes the user.
					// The next press is out of the search and back into the page.
					if (event.key !== 'Escape') return
					if (value !== '') {
						event.preventDefault()
						onChange('')
						return
					}
					event.currentTarget.blur()
				}}
			/>
		</div>
	)
}
