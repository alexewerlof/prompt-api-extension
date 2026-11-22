/**
 * The dev loop's environment, from a local `.env` that is not in the repository.
 *
 * The dev server is the one place that needs a real endpoint: a page outside the extension has
 * no host grant, so the provider, its key and its model have to be typed in once — unless they
 * come from a file. Vite already owns the convention (`.env`, `.env.local`, `.env.[mode]`,
 * `.env.[mode].local`, later files winning), so this reads through `loadEnv` rather than
 * parsing a file of its own: one set of rules, and `.env.local` is the one to keep secrets in.
 *
 * Only `LB_AI_*` is read. Vite's prefix filter is what keeps this from accidentally handing the
 * sandbox anything else in the environment.
 *
 * `process.env` wins over a file value when both are present — the same rule `node --env-file`
 * uses, so an exported variable stays the escape hatch without being able to be silently
 * overridden by a file someone forgot about.
 */
import { loadEnv } from 'vite'

const PREFIX = 'LB_AI_'

/**
 * Every `LB_AI_*` value in play: the files first, then whatever is already exported.
 *
 * An empty exported value still wins, because "set to nothing" is a decision — `LB_AI_MODEL=`
 * clears the model a file names rather than falling back to it.
 */
export function readDevEnv(root) {
	const values = { ...loadEnv('development', root, PREFIX) }
	for (const [key, value] of Object.entries(process.env)) {
		if (!key.startsWith(PREFIX) || value === undefined) continue
		values[key] = value
	}
	return values
}
