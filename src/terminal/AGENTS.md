# `src/terminal` — agent guide

The shell's own terminal: `terminal.html` + `TerminalApp.tsx`. It is **deployed and unlinked**, like `src/ui/` — nothing
in the product links to it, and it is reached by URL (`npm run serve` then `/terminal.html`). Its purpose is feedback: a
command can be tried as the model runs it, with no model in the loop.

Local rules:

- **It runs `runShellCommand` from `src/state/fs/shell.ts`, as `lm`.** That is the point of the page: what it prints is
  what the model reads, including the modes that refuse it. Never add a "run as the user" toggle — a terminal that
  showed more than the model can reach would answer the wrong question.
- **The transcript is drawn from `result.segments`, one block per command.** `ShellResult` carries the same content
  twice: `output` is what the model reads (each command echoed as `<cwd>$ <command>`), and `segments` is that per
  command without the echo. The terminal uses the second, because a page that shows its own prompt must not print the
  directory above every block as well. One entry per segment, so `pwd; ls` is two blocks and each can carry its own
  `exit N`.
- `Ctrl+L` clears the screen (there is no `clear` command), ArrowUp/ArrowDown walk the history of this page only.
- **The prompt names the account, from `SHELL_USER`** — the same constant `whoami` prints, so the two cannot disagree.
  The placeholder is `help`, which is how the command list is discovered; the header deliberately does not repeat the
  list, because a second copy is a second place to keep current.
- **The prompt is never `disabled`.** A disabled element loses the caret in browsers that are stricter than Chromium's
  headless build, so re-entry is guarded with a ref and the input stays mounted, enabled and focused; `54-terminal`
  watches the `disabled` attribute with a MutationObserver, because asserting focus alone passes even with the bug.
- Boot order is `initSettings()` then `initExplorerFilesystem()`, exactly as `src/files/main.tsx`: `/etc` is rendered
  from settings and `/var/chats` from the open chat, so a tree built first would be missing both on the first keystroke.
- `terminal.css` may style `.terminal*` only, and imports nothing but the kit — the same rule `files.css` follows. If a
  control is needed, it comes from `src/styles/kit/`.
- It is not a product surface: no Settings row, no rail link, no feature behind it. Deleting the folder and its
  `vite.config.ts` entry would cost the product nothing.
