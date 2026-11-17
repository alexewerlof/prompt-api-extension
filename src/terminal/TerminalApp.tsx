import {
	useCallback,
	useEffect,
	useRef,
	useState,
	type FormEvent,
	type KeyboardEvent,
	type MouseEvent as ReactMouseEvent,
} from 'react'
import { SquareTerminal } from 'lucide-react'
import { SHELL_USER, runShellCommand } from '../state/fs/shell'
import { settingsStatusStore } from '../state/settings'
import { useStore } from '../app/useStore'

interface Entry {
	id: number
	/** The command line as it ran, without the working directory the model's copy carries. */
	command: string
	/** What that command printed. Empty when it printed nothing. */
	text: string
	status: number
}

/**
 * The shell, as a terminal.
 *
 * A diagnostic surface, not a second product: it runs the same `runShellCommand` the `shell`
 * tool calls, as `lm`, so what it prints is what the model reads — including the refusal of
 * `~/.local/share/local-browser-ai/pages/.incoming`, which a terminal running as the user would
 * have hidden. If a command reads wrong here, it reads wrong for the model.
 *
 * The command line and its output are drawn from `result.segments`, not from `result.output`:
 * the same content, but with the prompt written here instead of the `<cwd>$ ` echo the model
 * needs. A terminal already shows where it is — in the prompt band and in every `pwd` — so
 * repeating the directory above every command would be noise at the top of each block.
 */
export function TerminalApp() {
	const status = useStore(settingsStatusStore)
	const [entries, setEntries] = useState<Entry[]>([])
	const [draft, setDraft] = useState('')
	const [history, setHistory] = useState<string[]>([])
	/** Where in the history the arrow keys are; null means "at the prompt". */
	const [cursor, setCursor] = useState<number | null>(null)
	/**
	 * Whether a command is in flight, as a ref rather than state.
	 *
	 * The prompt is never disabled: `disabled` on the focused element is the browser's cue to move
	 * focus to `<body>`, and a terminal that drops the caret on every Enter is unusable. A ref also
	 * settles this the moment the first Enter is handled, so a second one in the same tick cannot
	 * start a second run — state would still be stale at that point.
	 */
	/** Entry ids count up across submits, so a chain's blocks keep their own keys. */
	const nextId = useRef(0)
	const running = useRef(false)

	const input = useRef<HTMLInputElement>(null)
	const scroll = useRef<HTMLDivElement>(null)

	useEffect(() => {
		scroll.current?.scrollTo({ top: scroll.current.scrollHeight })
	}, [entries])

	const focus = useCallback(() => input.current?.focus(), [])

	/**
	 * Put the caret at the prompt when the page is clicked — except inside the transcript.
	 *
	 * The transcript is what the user selects and copies from, and focusing the input there would
	 * clear that selection for no benefit. The bar and the prompt band are the areas that mean
	 * "let me type", which is exactly where this belongs.
	 *
	 * Declared above the loading return with the other hooks: a hook after a conditional return
	 * runs on some renders and not others, which is the one rule React cannot forgive.
	 */
	const focusUnlessSelecting = useCallback(
		(event: ReactMouseEvent<HTMLDivElement>) => {
			const target = event.target as HTMLElement | null
			if (target?.closest('[role="log"]')) return
			focus()
		},
		[focus],
	)

	if (status !== 'ready') return <div className="page page--loading terminal">Loading the shell…</div>

	async function submit(event: FormEvent) {
		event.preventDefault()
		const command = draft.trim()
		if (command === '' || running.current) return

		running.current = true
		// The prompt empties at once, so anything typed while the command runs is the next one.
		// Focus is never touched: the element stays mounted, enabled and focused throughout.
		setDraft('')
		setCursor(null)
		setHistory((current) => [...current, command])
		try {
			const result = await runShellCommand(command)
			// One entry per command, so a chain reads as two blocks rather than one paragraph.
			const next: Entry[] =
				result.segments.length > 0
					? result.segments.map((segment) => ({
							id: nextId.current++,
							command: segment.command,
							text: segment.text,
							status: segment.status,
						}))
					: // A line the parser refused never became a command; the refusal is the whole entry.
						[{ id: nextId.current++, command, text: result.output, status: result.status }]
			setEntries((current) => [...current, ...next])
		} finally {
			running.current = false
			// A click on the transcript can have taken the caret; hand it back after the run.
			focus()
		}
	}

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.key === 'ArrowUp') {
			event.preventDefault()
			const next = cursor === null ? history.length - 1 : Math.max(0, cursor - 1)
			if (history[next] !== undefined) {
				setCursor(next)
				setDraft(history[next])
			}
			return
		}
		if (event.key === 'ArrowDown') {
			event.preventDefault()
			if (cursor === null) return
			const next = cursor + 1
			if (next >= history.length) {
				setCursor(null)
				setDraft('')
			} else {
				setCursor(next)
				setDraft(history[next] ?? '')
			}
			return
		}
		if (event.key === 'l' && (event.ctrlKey || event.metaKey)) {
			// The shell's own screen clear: `clear` is not a command, so Ctrl+L is.
			event.preventDefault()
			setEntries([])
		}
	}

	return (
		<div className="page terminal" onMouseDown={focusUnlessSelecting}>
			<header className="terminal__bar">
				<div className="terminal__brand">
					<SquareTerminal size={16} />
					<span>Terminal</span>
				</div>
			</header>

			<div className="terminal__scroll" ref={scroll} role="log" aria-label="Shell transcript">
				{entries.length === 0 ? (
					<p className="terminal__welcome">
						Type <code className="inline-code">help</code> to list the commands. Try{' '}
						<code className="inline-code">ls -l /</code>, <code className="inline-code">pwd</code>,{' '}
						<code className="inline-code">date</code>,{' '}
						<code className="inline-code">grep -n mounts /proc/mounts</code>.
						<br />
						Read-only: no pipes, no redirection, no globs, no network.
					</p>
				) : (
					entries.map((entry) => (
						<div key={entry.id} className="terminal__entry">
							<p className="terminal__command">{entry.command}</p>
							{entry.text !== '' && <pre className="terminal__output">{entry.text}</pre>}
							{entry.status !== 0 && <p className="terminal__status">exit {entry.status}</p>}
						</div>
					))
				)}
			</div>

			<form className="terminal__form" onSubmit={(event) => void submit(event)}>
				{/* The prompt names the account, as a shell prompt does: `whoami` answers the same
				    word, because both read `SHELL_USER`. The label is the input's, so clicking the
				    account focuses the prompt. */}
				<label className="terminal__prompt" htmlFor="terminal-input">
					<span className="terminal__user">{SHELL_USER}</span>
					<span className="terminal__sign">$</span>
				</label>
				<input
					id="terminal-input"
					ref={input}
					className="terminal__input"
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={onKeyDown}
					aria-label="Command"
					autoComplete="off"
					autoCapitalize="off"
					autoCorrect="off"
					spellCheck={false}
					placeholder="help"
				/>
			</form>
		</div>
	)
}
