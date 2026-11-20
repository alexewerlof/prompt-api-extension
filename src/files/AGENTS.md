# `src/files` — agent guide

The file explorer: the stored tree as the user sees it, with the shell in its bottom pane. A full page of its own
(`files.html`), opened from the **Files** row at the foot of the Settings rail, from Settings → General → Data, and kept
to one tab the way Settings is (`openFiles`).

Vocabulary for this area lives in `ontology.yml` under `filesystem` (filesystem, mount, inode, dent, link, mode, owner,
account, working-directory, page-library, rendered-file, transcript-file, chat-log, projection, terminal) plus `files`
for the page itself (file-explorer, file-tree, file-listing, path-breadcrumb, file-search, file-search-result,
files-route, pane-separator).

Local rules:

- **The look is the kit's.** `.files__*` here is the grid and nothing else: the tree rows (`.nav-row--tree`), the
  `ls -l` table (`.table`), the source pane (`.code-block`) and the seams (`.separator`) are `src/styles/kit/` and all
  appear in `ui.html` (`#containers`, `#data`). A rule that paints one of those belongs in the kit, and
  `src/styles/kit.test.ts` enforces it.
- The page reads as `user`, the account that owns the browser, so it sees every entry, and it is why `listPath` takes
  `{ hidden: true }` here and never from a tool.
- **Everything below a chat is a projection.** `history.jsonl` is the chat's log, `transcript.md` is the fold of it, and
  `pages/<host>/<path>.md` / `pastes/<file>` are page records rendered as documents — all read from the database per
  listing, with nothing written at capture time. The page's directories are implied by the records' paths and rendered
  on demand (`treeEntries` in `src/state/fs/providers.ts`), so `pages/example.com` exists because a capture there does.
  Opening a chat, adding a page and opening the explorer therefore cannot disagree; `59-explorer-sync` is that promise
  as a test. **Bodies are rendered lazily** (`ProviderEntry.read`), so a listing costs a header rather than a fold:
  `ls -l` reports the log's exact size, a page its record's `totalChars`, and `0` for a file that could only be sized by
  producing it — what `/proc` reports too.
- **The tree is a snapshot, so Refresh re-reads it.** `store.reload()` is what makes a second surface catch up, and the
  page calls it on Refresh and whenever the database channel says `chats`, `pages` or `fs` changed. A listing is cheap
  because it is one map; a stale one is expensive because it is wrong.
- **Deleting a chat's directory deletes the chat.** A path directly under `/var/chats` is looked up among the stored
  headers and routed to `deleteConversation`; otherwise `/var/chats` would list a chat that history does not, and the
  next boot would rebuild the directory it just lost.
- **The columns are `ls -l`'s, and nothing else.** Access is not derived into a column of its own: the owner and the
  mode bits already say what `lm` may do, `lm` is an ordinary account, and `/etc/passwd` says who it is. A "Model"
  column was a second opinion of the same bits and read as if it named the language model in use.
- **A heading that names a fact is a button that sorts by it.** Name, Mode, Owner, Size and Modified all sort; the
  delete cell holds a control and no fact, so it has no heading. `aria-sort` on the `<th>` is the whole state — the mark
  beside the label is drawn from it (Lucide's `list-sort-ascending` or `list-sort-descending`, absent for every other
  column until the pointer arrives) — so the announced order and the painted one cannot disagree. **Two glyphs, not one
  arrow turned over**: the shortened lines show the end the list runs to, and a rotated 9px triangle was a smudge at
  heading size. A new column opens ascending and the column in use turns around (`nextListingSort`); the name breaks
  every tie, because two entries of one size have no other fact to separate them and a table that reshuffles itself is
  unreadable. **The sort lives in `FilesApp`, not in `FileListing`**, because that component is keyed by the directory:
  the order the user picked is theirs across folders, and it is in memory only, like the pane widths.
- **A timestamp of `-` is a fact, not a gap.** `formatTimestamp(0)` is `-`, which is what a symlink and a rendered file
  whose source has no write time report. Never fall back to the read time: a listing whose rows all changed at the same
  instant is wrong about every one of them.
- **A desktop page, so the columns never stack.** A Chrome extension has no mobile build, so the three columns stay side
  by side however narrow the window and the terminal keeps its row under them. The boundaries are seams that can be
  dragged — `usePaneResize` and `resize.ts` in `src/app/`, the kit's `.separator` for the look — and each seam lives
  inside the pane whose edge it moves, so it is bounded by that pane's row. Widths and heights are in memory only: a
  reload opens at the stylesheet's own, exactly as the composer's height does.
- Four regions, four scroll containers (tree, listing, contents, transcript). Never make the window the scroll parent —
  the bar and the pane headings have to stay put while a long transcript scrolls under them.
- The tree is directories only. A file is reached from the listing, because a tree that mixes both has to be read
  instead of scanned. Children load on first expand and reload on `revision`.
- **A nested list has no indent of its own.** `.tree__children` must reset `padding: 0`, because the browser gives every
  `ul` a 40px `padding-inline-start` and that is a whole column of jump per level. The row carries the indent, and the
  step is `--tree-step` (folder glyph + the gap after it), so a child's **icon** starts exactly under its parent's
  **label text** — measured: depth 0 text at 45px, depth 1 icon at 45px, depth 2 icon at 66px. The step lives in the
  stylesheet rather than in `FileTree.tsx` so the icon size has one source of truth.
- **The tree has no heading, and the middle pane's heading is its path.** A label saying "Tree" above a tree spends a
  row on the one thing the pane's shape already says, so that column starts at the bar. The pane beside it names what it
  lists — `/home/user/Documents` — with a link for every folder above the one on screen: the slashes are punctuation and
  are never targets, and the folder on screen is text. Clicking a name is a route, so it pushes a history entry.
- **The file pane exists only while a file is open.** A directory route unmounts it and its seam, and the grid drops to
  two columns (`files__panes--no-file`), so nothing spends a column on saying it has nothing to show; `FileContent`
  therefore takes a `path: string` and has no empty state. Its heading is the file's **name** with the copy action on
  the trailing edge — the name names the thing and the button copies it, while the breadcrumb above already names the
  directory and the full path is the heading's tooltip — and there is no size, because a figure that has to be read to
  be useful is one the mode column already answers.
- **A file is coloured by its extension, and nothing else decides.** `languageForPath` in
  `src/app/components/code-highlight.ts` maps `history.jsonl` to the JSON grammar — JSONL is one object per line and the
  grammar's modes are not line-anchored, so it highlights per line — `transcript.md` and a captured page
  (`pages/example.com/pricing-…md`) to markdown, and `/etc/passwd` or any name with no extension to nothing, which is
  printed exactly as before. Never sniff content: the pane shows what the file is. **The one thing split off is a
  markdown document's frontmatter**, because `---` over a `key: value` line is also how a setext heading is written and
  the markdown grammar painted the closing fence as one bold heading over the last key; `highlightCode` colours that
  block with the YAML grammar instead, deciding what the block is with `parseFrontmatter` — the reader `toc`, an agent
  file and a skill already use — so no byte is rewritten, only painted. The palette is the transcript's own `--code-*`,
  so one answer reads the same in both places; the cost is one span per token, which is why `MAX_HIGHLIGHT_CHARS` caps
  painting at 100k while `MAX_PREVIEW_CHARS` still clips printing at 200k.
- **A markdown file also offers the document it describes.** `Rendered`/`Raw` is a `.segmented` in the pane head, shown
  only for an extension the explorer can render (`MARKDOWN_EXTENSIONS`, its own small vocabulary), and **Raw is the
  default** because the pane is the file first. The rendered body is `MarkdownBody` — the panel's `Markdown` over the
  shared `.markdown`, never a second stylesheet — reached through `lazy()` so Streamdown, its Tailwind utilities and
  `markdown.css` arrive in a chunk fetched on the first click and never on the explorer's first paint. A link in it
  opens a tab rather than navigating the page away. The choice is remembered across files, like the listing's sort.
- **A tree row uses the Settings rail's selection language**: `--nav-bg-selected` with `--nav-fg-selected`, hover on the
  `--nav-bg-hover` pair. Take the pair, never one half — a previous version used the rail's _foreground_ on a
  translucent `--accent-soft` fill, which is fine in light and unreadable in dark (`--nav-fg-selected` is near-black
  there). No glyph in the row has a colour of its own — the folder, the label and the disclosure chevron all inherit the
  row's — so the icon, its name and its chevron are one colour in normal, hover and selected alike. The icon-only token
  that used to be there left a selected row's grey glyph on a light fill in dark, and a faint-tinted chevron read as an
  unrelated control. Only the chevron's hover fill separates it, and only because it is a control of its own. Density is
  deliberately not shared: the rail's 40px row is a menu, this is a tree, so the row stays 26px.
- An entry's icon says what a click will do, so it follows the type and not the mode: a directory is
  `Folder`/`FolderOpen`, a symlink is `Link2`, everything else is `FileText`. A folder drawn as a page makes the eye
  re-read the mode column to find out where it is. The listing and the tree use the same pair for the same reason.
- Deleting confirms in the row, never in a modal: the row is the object, and the app has no native dialogs anywhere. A
  directory goes with its contents, so its button says `Delete folder`.
- It never writes. There is no rename, no move, no create and no chmod: those are capabilities the model reaches through
  tools and the user through Settings. This page exists to look and to remove.

## The terminal pane

- **It is mounted inside the directory on screen**, which is what stands in for `cd`. The shell has none, so the user
  picks the folder with the tree and the prompt is already there: `runShellCommand(command, cwd)` takes the directory
  per call, the prompt reads `lm:/etc$`, and a command in flight keeps the directory whose prompt it appeared under.
  Nothing a command does can change what the next one means.
- It runs as `lm`, through the same `runShellCommand` the model's `shell` tool calls, so what it prints is what the
  model reads — including the refusals. `Ctrl+L` clears the screen (there is no `clear` command) and the transcript is
  drawn from `result.pipelines`, one block per pipeline (`find . | wc -l` is one row, `pwd; ls` is two).
- **The prompt is never `disabled`** — a disabled element loses the caret in browsers stricter than Chromium's headless
  build — so re-entry is guarded with a ref and the input stays mounted, enabled and focused. A collapsed pane unmounts
  the body, so focus is handed to the toggle instead of falling to `<body>`.
- The head names the full path and folds the body away; the seam above the pane resizes it, and a drag from the
  collapsed head opens it. The transcript keeps a three-line `min-height`, which is the floor the seam measures.
- `terminal.css` may style `.terminal*` only, and imports nothing but the kit. `56-files-panes` is the scenario for the
  seams and the pane; `54-terminal` is the commands.

## The search

- **One `cwd`, one `file`, and they come from the URL.** `FilesApp` holds exactly two pieces of navigation state; the
  tree highlights `cwd`, the listing and the results highlight `file`. A directory route is `{ cwd: path, file: null }`
  and a file route is `{ cwd: dirname(path), file: path }`, both decided by `resolveFilesRoute` in `route.ts` with a
  `stat` — never by reading the name, because a symlink, a directory with a dot in its name and a rendered file all
  exist here. A path that cannot be reached keeps its URL and becomes the directory, so the middle pane shows the POSIX
  error instead of a lie.
- **`main.tsx` resolves the route before the first paint.** A page that painted the root and then jumped to the file in
  the URL would lie for a frame, and Back would still be showing the lie.
- **The fragment is the route, and the browser owns it**: `#/` for the root, `#/a/b` for a directory, `#/a/b/file.md`
  for a file (`parseFilesHash`/`filesHash`/`filesUrl` in `src/core/files-route.ts`, pure and unit-tested). A directory
  and a file click each `pushState`; an unknown fragment is rewritten to `/`; the canonical fragment is `replaceState`d
  on mount; `popstate` and `hashchange` apply a restored route and never push, because the entry being restored is
  already the history entry. A resolve is guarded by a token so two fast clicks cannot paint out of order.
- **A delete replaces the entry, never pushes one.** Back is for returning to a place, and a place that no longer exists
  would only show the error again.
- **The search is scoped to `cwd`, and it is not in the URL.** It reuses `find`'s recursion — `searchTree` in
  `src/core/fs/search.ts`, bound to the stored tree as `user` with `{ hidden: true }` by `searchFileTree` in
  `src/state/fs/search.ts`. Never write a second walk: the command and the box have to agree about what is under a
  directory. `includeRoot: false`, because the scope is not a hit. Matching is `matchesNameQuery`: `*`/`?` are a
  whole-name pattern when present, and everything else is a case-insensitive substring.
- **A folder result opens and clears the query; a file result keeps it.** A folder changes the scope the query was
  pointing at; a file is what the user is comparing, so replacing the results with a listing would make them useless.
  The query is not in the URL because a keystroke is not a place — Back should walk directories, not spellings.
- The results pane is **not `ls -l`**: it prints Name, Location (relative to the scope, `.` for a direct child), Size
  and Modified, because a hit from any depth needs to say where it is. A directory's size and a symlink's are `—`, and
  `formatTimestamp` keeps `-` meaning "no time". `EntryIcon` is shared with the listing so one entry cannot look like
  two different things.
- The search debounces at 200 ms, keeps the previous rows while the next run asks the tree, and reports truncation,
  `unreadable` folders and the match count instead of quietly stopping. Escape empties the box before it blurs.

See `../AGENTS.md` for the filesystem itself and `../state/fs/` for the API it reads.
