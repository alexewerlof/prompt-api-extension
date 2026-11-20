import { ExternalLink } from 'lucide-react'
import { openFiles } from '../platform/chrome'

/**
 * A file named by its path, which opens it in the file explorer.
 *
 * Settings has two lists whose items *are* files — an agent's `AGENT.md` and a skill's
 * `SKILL.md` — and neither is rendered here: the section links to the document and the explorer
 * shows it. One atom for both, so the two lists cannot grow two different ways of saying
 * "open this file".
 *
 * A button rather than an `<a>`: the target is a page of this extension, opened through
 * `tabs.update` so an explorer that is already open moves instead of a second one appearing.
 */
export function FileLink({ path, label = 'Open' }: { path: string; label?: string }) {
	return (
		<button
			type="button"
			className="button button--ghost button--sm file-link"
			title={path}
			onClick={() => void openFiles(path)}
		>
			<ExternalLink size={13} />
			{label}
		</button>
	)
}
