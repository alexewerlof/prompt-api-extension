# `src/vfs` — the tree, as source

The virtual filesystem the model works in, mirrored in the repository. A path the model can `ls` is a folder here, and a
file the model reads is a module here, so "where does `/proc/version` come from?" is answered by opening
`src/vfs/proc/version.ts` rather than by grepping for a string.

## The mirror

| Source              | Tree path                   | Notes                                                     |
| ------------------- | --------------------------- | --------------------------------------------------------- |
| `types.ts`          | —                           | `Mount`, `MountKind`, `MountProviderId`, `StorageBackend` |
| `mounts.ts`         | `/` — the table             | `MOUNTS`, `findMount`, `mountRoots`, the `mount` columns  |
| `mapping.ts`        | —                           | provider id → folder; the guard's data                    |
| `tree.ts`           | —                           | children of a nested projection (shared by `pages/`)      |
| `bin/`              | `/bin`                      | one executable per command, plus the registry             |
| `etc/accounts.ts`   | `/etc/passwd`, `/etc/group` | the account table, rendered                               |
| `usr/share/`        | `/usr/share`                | `system.md`, and the `?raw` loader in `index.ts`          |
| `usr/share/agents/` | `/usr/share/.agents`        | alias: the dot is dropped                                 |
| `usr/share/skills/` | `/usr/share/skills`         | one directory per skill                                   |
| `proc/`             | `/proc`                     | `tabs/<id>.json`, `version`, `cpuinfo`                    |
| `live/`             | `/live`                     | `p1.md` … and `tab.md`                                    |
| `var/chats/`        | `/var/chats`                | `index.md`, `transcript.md`, one directory per chat       |
| `var/chats/pages/`  | `/var/chats/<id>/pages/…`   | a capture's **original** path, and its document           |
| `home/user/memory/` | `~/memory`                  | the notes' rules: caps, names, refusals                   |
| `tmp/`              | `/tmp`                      | the row and `SCRATCH_MAX_BYTES`                           |

**A dot directory is aliased, not reproduced.** `/usr/share/.agents` is `usr/share/agents/`, and `~/.agents` has no
folder at all: a dot entry is invisible in most editors and file pickers, and three tools (Vite's glob,
`tsconfig.include`, ESLint) treat dotted paths inconsistently. The alias is stated here so the mapping stays readable in
both directions.

**A row lives in its mount's folder when that folder exists.** `/tmp` has no renderer, so its row sits in `tmp/row.ts`
beside the cap that belongs to it; `/home/user/Documents` renders nothing and its row stays in `mounts.ts`, where the
rows without code are written together. Either way `mounts.ts` is the composed table, and it is the only place that
lists every row.

**A page's code lives where its original file is.** A capture is stored at `/var/chats/<id>/pages/<host>/…` — that is
the path the frozen block names and the one `PageSnapshot.filePath` holds — so the document is rendered by
`var/chats/pages/`. The shared library at `~/.local/share/pages` lists the same records; it is a view, not a second
document, which is why it has no folder.

## The layer rule, and why

A module in this folder may import `src/core`, and **never** `src/state` or `src/platform`.

- This folder answers _what does the file say_. A renderer takes plain records and returns strings, so it is testable in
  milliseconds and cannot reach a database or a tab.
- `src/state/fs/<mount>.ts` answers _where do the records come from_: it awaits IndexedDB, folds a chat, asks a tab, and
  builds the `ProviderEntry[]` this folder's renderer then stringifies.
- The service worker's bundle (`vite.sw.config.ts` → `src/browser/tools.ts`) must not gain a renderer, a globbed skill
  or a mount row. The rule is enforced by `no-restricted-imports` in `eslint.config.js`; a disable is a review comment.

Paths themselves are `src/core/fs/locations.ts`, because two layers below the tree — a page block and the open-tab note
— have to name a document without importing a mount.

## Adding a mount

1. A row in `src/vfs/mounts.ts` (or `src/vfs/<mount>/mount.ts` when the mount has code).
2. A provider id in `src/vfs/types.ts`, a renderer here, and one `src/state/fs/<mount>.ts` that returns entries —
   `providerEntries` dispatches to it.
3. A folder added to `mapping.ts`; `mapping.test.ts` fails until the id, the row and the folder agree.
4. The `STANDARD_TREE` entry in `src/state/fs/fs.ts` if the mount point is a real directory, and a line in the root
   `AGENTS.md` mount table.
