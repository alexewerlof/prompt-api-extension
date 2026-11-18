/**
 * Short-option parsing.
 *
 * GNU's short options, minus the parts nobody types: `-l` is a switch, `-n 5` and `-n5` are the
 * same option, `-ln` is two switches, `--` ends the options, and anything else is an error that
 * names the flag. Long options are deliberately absent — `--lines=5` is one more shape to get
 * wrong and nothing here needs it.
 *
 * One exception, because `find` needs it: an entry of `values` with more than one character is a
 * **whole-token** option — `-name '*.md'`, `-maxdepth 2`, or `-name=*.md` — split off before the
 * single-character cluster loop, so `-name` can never be read as `-n ame`.
 */

export interface ArgSpec {
	/** Short flags that take no value, e.g. `'l'` for `-l`. */
	switches?: string
	/**
	 * Flags that take a value: one character (`'n'`, for `-n 5` and `-n5`) or a whole token
	 * (`'name'`, for `-name 5` and `-name=5`).
	 */
	values?: readonly string[]
	/** Accept `-3` as `-n 3`, the way `head -3` and `tail -3` work. */
	numericShorthand?: boolean
}

export interface ParsedArgs {
	switches: ReadonlySet<string>
	values: ReadonlyMap<string, string>
	/** Everything that is not an option, in the order it was given. */
	operands: string[]
}

export type ArgsResult = { ok: true; args: ParsedArgs } | { ok: false; error: string }

/**
 * A whole-token value option, as `-name`, `-name value` or `-name=value`.
 *
 * Only names longer than one character are candidates, so nothing here can shadow `-n`, and the
 * caller's `takesValue` set decides which names are options at all.
 */
function wholeToken(arg: string, takesValue: ReadonlySet<string>): { flag: string; inline?: string } | undefined {
	if (!arg.startsWith('-') || arg.startsWith('--')) return undefined
	const body = arg.slice(1)
	const equals = body.indexOf('=')
	const flag = equals === -1 ? body : body.slice(0, equals)
	if (flag.length < 2 || !takesValue.has(flag)) return undefined
	return { flag, inline: equals === -1 ? undefined : body.slice(equals + 1) }
}

/**
 * Split an argument list into switches, options and operands.
 *
 * `argv` is everything **after** the command name, so a command can pass `argv.slice(1)` and
 * get its own options without the registry having to know the shape of any of them.
 */
export function parseArgs(argv: string[], spec: ArgSpec): ArgsResult {
	const switches = new Set<string>()
	const values = new Map<string, string>()
	const operands: string[] = []
	const takesValue = new Set(spec.values ?? [])
	let optionsEnded = false

	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index]
		if (arg === undefined) continue

		// `-` alone is a file name in POSIX, so it is an operand; the commands that cannot read
		// stdin refuse it later, with a sentence that says so.
		if (optionsEnded || arg === '' || arg === '-' || !arg.startsWith('-')) {
			operands.push(arg)
			continue
		}

		if (arg === '--') {
			optionsEnded = true
			continue
		}

		const whole = wholeToken(arg, takesValue)
		if (whole) {
			if (whole.inline !== undefined) {
				values.set(whole.flag, whole.inline)
				continue
			}
			const next = argv[index + 1]
			if (next === undefined) return { ok: false, error: `option -${whole.flag} needs a value` }
			index += 1
			values.set(whole.flag, next)
			continue
		}

		if (spec.numericShorthand && /^-\d+$/.test(arg)) {
			values.set('n', arg.slice(1))
			continue
		}

		for (let offset = 1; offset < arg.length; offset += 1) {
			const flag = arg[offset]
			if (flag === undefined) continue

			if (takesValue.has(flag)) {
				const attached = arg.slice(offset + 1)
				if (attached !== '') {
					values.set(flag, attached)
				} else {
					const next = argv[index + 1]
					if (next === undefined) return { ok: false, error: `option -${flag} needs a value` }
					index += 1
					values.set(flag, next)
				}
				// The rest of this argument was the value, so the cluster ends here.
				break
			}

			if (spec.switches?.includes(flag)) {
				switches.add(flag)
				continue
			}

			return { ok: false, error: `invalid option -- '${flag}'` }
		}
	}

	return { ok: true, args: { switches, values, operands } }
}

/**
 * A whole non-negative count, or `undefined`.
 *
 * `Number('1e3')` is 1000 and `parseInt('12abc')` is 12; neither is what `head -n` accepted, and
 * silently reading either is how a model gets 12 lines when it asked for something else.
 */
export function parseCount(value: string): number | undefined {
	if (!/^\d+$/.test(value)) return undefined
	const parsed = Number(value)
	return Number.isSafeInteger(parsed) ? parsed : undefined
}
