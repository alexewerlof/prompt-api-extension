import {
	useCallback,
	useEffect,
	useRef,
	useState,
	type FormEvent,
	type KeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type PointerEvent,
} from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { compactPath } from '../core/fs/path'
import { resizeLimits } from '../app/resize'
import { usePaneResize } from '../app/use-pane-resize'
import { SHELL_USER, runShellCommand } from '../state/fs/shell'

/** How much of the working directory the prompt spells out before it is shortened from the front. */
const PROMPT_PATH_CHARS = 28

interface Entry {
	id: number
	/** The command line as it ran, without the working directory the model's copy carries. */
	command: string
	/** What that command printed. Empty when it printed nothing. */
	text: string
	status: number
}

/**
 * The shell, as the file explorer's bottom pane.
 *
 * A diagnostic surface, not a second product: it runs the same `runShellCommand` the `shell`
 * tool calls, as `lm`, so what it prints is what the model reads — including the refusal of
 * `~/.local/share/local-browser-ai/pages/.incoming`, which a terminal running as the user would
 * have hidden. If a command reads wrong here, it reads wrong for the model.
 *
 * **It is mounted inside the directory it is showing**, which is the whole reason it lives here:
 * the shell has no `cd`, so the user picks a folder in the tree and the prompt is already there.
 * `cwd` is passed per command and never kept — navigating away changes the *next* command, and a
 * command already running keeps the directory whose prompt it appeared under.
 *
 * The command line and its output are drawn from `result.segments`, not from `result.output`:
 * the same content, but with the prompt written here instead of the `<cwd>$ ` echo the model
 * needs. The prompt band already names the directory, so repeating it above every block would
 * be noise at the top of each one.
 */
export function TerminalPane({ cwd }: { cwd: string }) {
	const [entries, setEntries] = useState<Entry[]>([])
	const [draft, setDraft] = useState('')
	const [history, setHistory] = useState<string[]>([])
	/** Where in the history the arrow keys are; null means "at the prompt". */
	const [cursor, setCursor] = useState<number | null>(null)
	/** Whether the body is folded away, leaving the head and its toggle. */
	const [collapsed, setCollapsed] = useState(false)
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
	const pane = useRef<HTMLElement>(null)
	const toggle = useRef<HTMLButtonElement>(null)

	useEffect(() => {
		scroll.current?.scrollTo({ top: scroll.current.scrollHeight })
	}, [entries])

	const focus = useCallback(() => input.current?.focus(), [])

	/**
	 * What the DOM says about the gesture about to start. The pane is the region, its transcript
	 * is the part that gives way, and the three panes above are the peer the ceiling protects —
	 * measured off the grid's own box, because the row is what the terminal competes with.
	 */
	const measure = () => {
		const element = pane.current
		if (!element) return null
		const size = element.getBoundingClientRect().height
		const parentHeight = element.parentElement?.getBoundingClientRect().height ?? size
		const body = scroll.current
		return {
			size,
			limits: resizeLimits({
				size,
				giveWaySize: body?.clientHeight ?? 0,
				// The transcript's own minimum, from the stylesheet, so the floor is measured
				// rather than guessed. Collapsed there is no body, and the pane is its floor.
				giveWayFloor: body ? Number.parseFloat(getComputedStyle(body).minHeight) || 0 : 0,
				peerSize: parentHeight - size,
			}),
		}
	}

	const resize = usePaneResize({
		axis: 'row',
		anchor: 'end',
		label: 'Resize terminal',
		title: 'Drag to resize · double-click to reset',
		measure,
	})

	/**
	 * Pulling the line up from the collapsed head is a request to open it: the pointer is
	 * already saying "this much", and a dead line there would only be a surprise.
	 */
	const separatorProps = {
		...resize.separatorProps,
		onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
			if (collapsed) setCollapsed(false)
			resize.separatorProps.onPointerDown(event)
		},
	}

	/**
	 * The head's chevron: fold the body away, or bring it back at the height it had.
	 *
	 * Focus follows the thing the user can still reach — a caret left in an unmounted input
	 * would fall to `<body>`, and one that appears with the body is where typing belongs.
	 */
	const toggleCollapsed = () => {
		if (collapsed) {
			setCollapsed(false)
			requestAnimationFrame(() => input.current?.focus())
			return
		}
		toggle.current?.focus()
		setCollapsed(true)
	}

	/**
	 * Put the caret at the prompt when the pane is clicked — except inside the transcript, which
	 * the user selects and copies from (focusing would clear the selection), and except on the
	 * head, whose toggle is a control of its own.
	 */
	const focusUnlessSelecting = (event: ReactMouseEvent<HTMLElement>) => {
		const target = event.target as HTMLElement | null
		if (target?.closest('[role="log"], .terminal__head')) return
		focus()
	}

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
			const result = await runShellCommand(command, cwd)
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
		<section
			ref={pane}
			className={`files__pane files__pane--terminal terminal${collapsed ? ' terminal--collapsed' : ''}`}
			aria-label="Terminal"
			style={collapsed ? { height: 'auto' } : resize.size === null ? undefined : { height: resize.size }}
			onMouseDown={focusUnlessSelecting}
		>
			{/* The seam above the pane: it overhangs 5px into the panes above, so the row of
			    three and the terminal can still be caught once the terminal is at its floor. */}
			<div
				className={`files__separator files__separator--terminal separator separator--row${resize.resizing ? ' separator--dragging' : ''}`}
				{...separatorProps}
			/>

			<div className="files__pane-head terminal__head" title={cwd}>
				<span className="terminal__path">{cwd}</span>
				<button
					type="button"
					ref={toggle}
					className="button button--ghost button--icon terminal__toggle"
					aria-expanded={!collapsed}
					aria-label={collapsed ? 'Expand terminal' : 'Collapse terminal'}
					title={collapsed ? 'Expand terminal' : 'Collapse terminal'}
					onClick={toggleCollapsed}
				>
					{collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
				</button>
			</div>

			{!collapsed && (
				<>
					<div className="terminal__scroll" ref={scroll} role="log" aria-label="Shell transcript">
						{entries.length === 0 ? (
							<p className="terminal__welcome">
								Type <code className="inline-code">help</code> to list the commands. Try{' '}
								<code className="inline-code">mount</code>, <code className="inline-code">ls -l</code>,{' '}
								<code className="inline-code">find . -name *.md</code>,{' '}
								<code className="inline-code">grep -n lm /etc/passwd</code>.
								<br />
								Read-only: no pipes, no redirection, no network. The folder in the tree is the working
								directory.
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
						{/* The prompt names the account and the directory, as a shell prompt does:
						    `whoami` answers `SHELL_USER`, and `pwd` answers the path. The label is the
						    input's, so clicking the prompt focuses it. The path is shortened from its
						    front, because the end of a path is where the command will run. */}
						<label className="terminal__prompt" htmlFor="terminal-input" title={`${SHELL_USER} in ${cwd}`}>
							<span className="terminal__user">{SHELL_USER}</span>
							<span className="terminal__where">:{compactPath(cwd, PROMPT_PATH_CHARS)}</span>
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
				</>
			)}
		</section>
	)
}
