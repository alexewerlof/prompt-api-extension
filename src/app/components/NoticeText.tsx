import type { NoticePart } from '../../core/notice'
import { openSettings } from '../../platform/chrome'

/**
 * One notice sentence, drawn from its parts.
 *
 * A word that names a Settings section becomes the kit's `.notice__link` — the same atom a run-limit banner uses
 * for its number — so "Add a provider in Settings" is a sentence whose word opens the page that fixes it, rather
 * than a sentence that merely mentions where to go. The link
 * is the section's own route (`settings.html#providers`), not a generic Settings page: a user who
 * is told where the fix is should not then have to find it in the rail.
 */
export function NoticeText({ parts }: { parts: NoticePart[] }) {
	return (
		<>
			{parts.map((part, index) =>
				part.kind === 'text' ? (
					<span key={index}>{part.text}</span>
				) : (
					<button
						key={index}
						type="button"
						className="notice__link"
						title={part.title}
						onClick={() => void openSettings(part.section)}
					>
						{part.text}
					</button>
				),
			)}
		</>
	)
}
