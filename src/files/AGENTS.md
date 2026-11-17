# `src/files` — agent guide

The file explorer: the stored tree as the user sees it. A full page of its own (`files.html`), opened from the **Files**
row at the foot of the Settings rail, from Settings → General → Data, and kept to one tab the way Settings is
(`openFiles`).

Vocabulary for this area lives in `ontology.yml` under `filesystem` (filesystem, mount, inode, dent, link, mode, owner,
account, working-directory, quarantine, page-library, rendered-file, transcript-file) plus `ui` for the panes.

Local rules:

- **The look is the kit's.** `.files__*` here is the three-pane layout only: the bar, the breadcrumb, the tree rows
  (`.nav-row--tree`), the `ls -l` table (`.table`) and the source pane (`.code-block`) are `src/styles/kit/` and all
  appear in `ui.html` (`#containers`, `#data`). A rule that paints one of those belongs in the kit, and
  `src/styles/kit.test.ts` enforces it.
- The page reads as `user`, the account that owns the browser, so it sees every entry including
  `~/.local/share/local-browser-ai/pages/.incoming`, and it is why `listPath` takes `{ hidden: true }` here and never
  from a tool.
- **The columns are `ls -l`'s, and nothing else.** Access is not derived into a column of its own: the owner and the
  mode bits already say what `lm` may do, `lm` is an ordinary account, and `/etc/passwd` says who it is. A "Model"
  column was a second opinion of the same bits and read as if it named the language model in use.
- **A timestamp of `-` is a fact, not a gap.** `formatTimestamp(0)` is `-`, which is what a symlink and a rendered file
  whose source has no write time report. Never fall back to the read time: a listing whose rows all changed at the same
  instant is wrong about every one of them.
- Three panes, three scroll containers. Never make the window the scroll parent — the bar and the pane headings have to
  stay put while a long transcript scrolls under them.
- The tree is directories only. A file is reached from the listing, because a tree that mixes both has to be read
  instead of scanned. Children load on first expand and reload on `revision`.
- **A nested list has no indent of its own.** `.tree__children` must reset `padding: 0`, because the browser gives every
  `ul` a 40px `padding-inline-start` and that is a whole column of jump per level. The row carries the indent, and the
  step is `--tree-step` (folder glyph + the gap after it), so a child's **icon** starts exactly under its parent's
  **label text** — measured: depth 0 text at 45px, depth 1 icon at 45px, depth 2 icon at 66px. The step lives in the
  stylesheet rather than in `FileTree.tsx` so the icon size has one source of truth.
- The breadcrumb names the middle pane, not the window, so it sits in the bar's middle grid track.
- **A tree row uses the Settings rail's selection language**: `--nav-bg-selected` with `--nav-fg-selected`, and
  `--nav-icon-selected` for the glyph, hover on the `--nav-bg-hover` pair. Take the pair, never one half — a previous
  version used the rail's _foreground_ on a translucent `--accent-soft` fill, which is fine in light and unreadable in
  dark (`--nav-fg-selected` is near-black there). Density is deliberately not shared: the rail's 40px row is a menu,
  this is a tree, so the row stays 26px.
- An entry's icon says what a click will do, so it follows the type and not the mode: a directory is
  `Folder`/`FolderOpen`, a symlink is `Link2`, everything else is `FileText`. A folder drawn as a page makes the eye
  re-read the mode column to find out where it is. The listing and the tree use the same pair for the same reason.
- Deleting confirms in the row, never in a modal: the row is the object, and the app has no native dialogs anywhere. A
  directory goes with its contents, so its button says `Delete folder`.
- It never writes. There is no rename, no move, no create and no chmod: those are capabilities the model reaches through
  tools and the user through Settings. This page exists to look and to remove.

See `../AGENTS.md` for the filesystem itself and `../state/fs/` for the API it reads.
