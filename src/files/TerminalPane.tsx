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
import { ChevronDown, ChevronRight } from 'lucide-react'
import { resizeLimits } from '../app/resize'
import { usePaneResize } from '../app/use-pane-resize'
import { exitLine } from '../core/fs/shell/output'
import { SHELL_USER, runShellCommand } from '../state/fs/shell'
import { PathCrumbs } from './PathCrumbs'

interface Line {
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
 * the shell has no `cd`, so the user picks a folder with the tree — or with the path in the head
 * — and the prompt is already there. `cwd` is passed per command and never kept: navigating away
 * changes the *next* command, and a command already running keeps its own directory.
 *
 * **One command at a time.** The body holds the result of the last submission and nothing else:
 * a chain's segments side by side, replaced whole by the next command. There is no scrolling
 * history to read back, so there is no autoscroll and no screen of stale output — the pane
 * answers "what does this print" one question at a time.
 *
 * The head is the prompt: the disclosure, the path and the line to type in, in that order. The
 * path lives here because the prompt *is* the directory — the row reads `[…] /var/chats $` and
 * means "run this here".
 */
export function TerminalPane({ cwd, onNavigate }: { cwd: string; onNavigate: (path: string) => void }) {
	/** The last submission's output, one entry per segment of the command line. */
	const [lines, setLines] = useState<Line[]>([])
	const [draft, setDraft] = useState('')
	/** Commands issued from this pane, so ArrowUp is the one affordance a terminal owes. */
	const [history, setHistory] = useState<string[]>([])
	/** Where in the history the arrow keys are; null means "at the prompt". */
	const [cursor, setCursor] = useState<number | null>(null)
	/** Whether the output is folded away. The prompt stays: only the result goes. */
	const [collapsed, setCollapsed] = useState(false)
	/**
	 * Whether a command is in flight, as a ref rather than state.
	 *
	 * The prompt is never disabled: `disabled` on the focused element is the browser's cue to move
	 * focus to `<body>`, and a terminal that drops the caret on every Enter is unusable. A ref also
	 * settles this the moment the first Enter is handled, so a second one in the same tick cannot
	 * start a second run — state would still be stale at that point.
	 */
	const running = useRef(false)

	const input = useRef<HTMLInputElement>(null)
	const body = useRef<HTMLDivElement>(null)
	const pane = useRef<HTMLElement>(null)

	// A new result is read from its first line, so the pane never opens halfway down a listing.
	useEffect(() => {
		body.current?.scrollTo({ top: 0 })
	}, [lines])

	const focus = useCallback(() => input.current?.focus(), [])

	/**
	 * What the DOM says about the gesture about to start. The pane is the region, its output is
	 * the part that gives way, and the three panes above are the peer the ceiling protects —
	 * measured off the grid's own box, because the row is what the terminal competes with.
	 */
	const measure = () => {
		const element = pane.current
		if (!element) return null
		const size = element.getBoundingClientRect().height
		const parentHeight = element.parentElement?.getBoundingClientRect().height ?? size
		const output = body.current
		return {
			size,
			limits: resizeLimits({
				size,
				giveWaySize: output?.clientHeight ?? 0,
				// The output's own minimum, from the stylesheet, so the floor is measured rather
				// than guessed. Collapsed there is no output, and the head is the whole pane.
				giveWayFloor: output ? Number.parseFloat(getComputedStyle(output).minHeight) || 0 : 0,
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
	 * The head's chevron: fold the output away, or bring it back at the height it had.
	 *
	 * Focus needs no handoff: the prompt lives in the head and is never unmounted, so folding the
	 * output cannot take the caret out of it. A command submitted to a folded pane opens it, so
	 * what it printed is never hidden by the state it was typed in.
	 */
	const toggleCollapsed = () => setCollapsed((current) => !current)

	/**
	 * Put the caret at the prompt when the pane is clicked — except inside the output, which the
	 * user selects and copies from (focusing would clear the selection).
	 */
	const focusUnlessSelecting = (event: ReactMouseEvent<HTMLElement>) => {
		const target = event.target as HTMLElement | null
		if (target?.closest('.terminal__scroll')) return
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
		// A folded pane still runs the command, so it opens to show what it printed.
		setCollapsed(false)
		try {
			const result = await runShellCommand(command, cwd)
			// A parsed line is one entry per pipeline (`pwd; ls` is two, `find . | wc -l` is one),
			// and a refused one never became a command, so its refusal is the whole answer. Either
			// way this *replaces* the previous result: the pane shows one command at a time.
			setLines(
				result.pipelines.length > 0
					? result.pipelines
					: [{ command, text: result.output, status: result.status }],
			)
		} finally {
			running.current = false
			// A click on the output can have taken the caret; hand it back after the run.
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
			// There is no `clear` command, so Ctrl+L is the one: it empties the pane back to the
			// welcome line, which is all a single result can be cleared to.
			event.preventDefault()
			setLines([])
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

			<div className="files__pane-head terminal__head">
				<button
					type="button"
					className="button button--ghost button--icon terminal__toggle"
					aria-expanded={!collapsed}
					aria-label={collapsed ? 'Show command output' : 'Hide command output'}
					title={collapsed ? 'Show command output' : 'Hide command output'}
					onClick={toggleCollapsed}
				>
					{collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
				</button>

				{/* The path is the prompt: it names the directory the command runs in, one click per
				    ancestor, and it is the row the listing above used to name itself with. */}
				<PathCrumbs path={cwd} onNavigate={onNavigate} />

				<form className="terminal__form" onSubmit={(event) => void submit(event)}>
					{/* The account is the quiet half of the prompt and the `$` is the part that means
					    "type here". The directory is already spelled out to the left, so the prompt
					    does not repeat it; the label is the input's, so clicking it focuses it. */}
					<label className="terminal__prompt" htmlFor="terminal-input" title={`${SHELL_USER} in ${cwd}`}>
						$<span className="sr-only"> command</span>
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

			{!collapsed && (
				<div className="terminal__scroll" ref={body} aria-label="Command output">
					{lines.length === 0 ? (
						<p className="terminal__welcome">
							Type <code className="inline-code">help</code> to list the commands. Try{' '}
							<code className="inline-code">mount</code>, <code className="inline-code">ls -l</code>,{' '}
							<code className="inline-code">grep -n lm /etc/passwd</code>, or a pipeline like{' '}
							<code className="inline-code">find . -name *.md | head -n 5</code>.
							<br />
							Read-only: no redirection, no network. The path in the prompt is the folder the command runs
							in.
						</p>
					) : (
						lines.map((line, index) => (
							<div key={`${index}-${line.command}`} className="terminal__entry">
								<p className="terminal__command">{line.command}</p>
								{line.text !== '' && <pre className="terminal__output">{line.text}</pre>}
								{line.status !== 0 && <p className="terminal__status">{exitLine(line.status)}</p>}
							</div>
						))
					)}
				</div>
			)}
		</section>
	)
}
