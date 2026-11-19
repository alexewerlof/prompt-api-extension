# `src/core` — agent guide

Pure domain: types, settings schema, token budget, context assembly, compaction, BM25, memory, MCP helpers. No
`chrome.*`, no React.

Vocabulary for this area lives in `ontology.yml` under `harness` (conversation, turn, run, step, answer, prompt),
`context`, `page`, `memory`, `models`, `tools`, `prompt-templates`, `errors` and `settings`. Add the term there before
adding the type here.

Local rules:

- Types are the concept in PascalCase (`Conversation`, `ContextPart`, `MemoryItem`); ids and enum values are kebab-case
  or lowercase (`page-handle` docs-side, `openai-compatible` in code).
- `context` is the assembled prompt, `page` is a page the user added, `contextWindow` is the capacity. Never a bare
  `context` for the latter two.
- `PageSnapshot` is stored (handle, frozen `block`, sections); `CapturedPage` is what extraction returns before the page
  joins a chat. Only `page-block.ts` turns one into the other, and it does so once — see `freezePage`. The same record
  is what a pasted text becomes (`kind: 'paste'`, `filePath` instead of `url`), which is why `page-block.ts` renders two
  blocks from one shape; `paste.ts` owns the size rule, the title and the one refusal both attachment kinds share.
- `markdown/sections.ts` is the splitter that turns a document into outline and chunks. It lives here rather than beside
  the extractor because this layer must not import `browser`, and `core` uses it too: a pasted text gets the same
  outline a captured page does, so `toc` and the block cannot disagree about where a section starts.
- `ContextPart.id` is a closed union shared with the meter; a page block is counted by the `page` part, not by
  `history`. `tools` is the tool definitions the request carries — counted from the same shapes `buildTools` uses
  (`toolDefinitionTokens` in `src/browser/tools.ts`), because a schema sent on every request is part of the budget and
  the pre-flight compaction check reads that figure. MCP tool schemas are deliberately not counted: they do not exist
  until a server has answered, which is after the check.
- Settings are validated by zod and versioned by `SETTINGS_VERSION`; a document at any other version is replaced by the
  defaults, because there is no migration path. `normalizeSettings` is what repairs a partially invalid _current_
  document (one bad MCP server must not reset providers), so a new field needs a schema default rather than a version
  bump.
- `tool-selection.ts` is the one place that decides what "on" means for a tool set (the built-in set or one MCP server):
  the tri-state for a group, the writes behind a checkbox, and which MCP tool skips approval. The composer tree and
  Settings → Tools both call it; a new rule belongs here, not in a component. It may take tool **names**, never a
  catalog entry — this layer does not know about discovery.
- `src/providers/catalog.ts` is the model catalog; `McpCatalogEntry` is the MCP catalog. Always qualify "catalog".
- `fs/` is the filesystem vocabulary and `fs/bin/` its shell. A command is a pure function of `(argv, ctx)` over an
  injected `ShellFs` port — no `src/state` import, no path resolution of its own, no error formatting. See
  `fs/bin/AGENTS.md` before adding one, and use `fs/bin/testing.ts` rather than the stores in a test.
- `markdown/headings.ts` is the one heading parser, and it exists because two readers needed it: the capture pipeline
  splits a page into sections with it, and the `toc` command prints them. A second scan would let the outline the model
  is shown and the section it can ask for disagree — silently, since a `#` inside a fence is only a heading to one of
  them. Its line numbers are 0-based against the text it was given, which is why `toc` adds the frontmatter's `bodyLine`
  from `fs/frontmatter.ts`.
- `log/` is a chat as a record: `events.ts` (the line types, one per fact), `fold.ts` (`foldChat` — the only code that
  turns lines into a `Conversation`), `jsonl.ts` (one JSON object per line, `seq` first), `import.ts` (a stored
  `Conversation` as lines, used by a test and a later file import). It imports nothing from `state/` and nothing from
  `browser/`, so the same fold runs in a test, in the panel and in a projection. **Adding an event means teaching the
  fold**, and nothing may rewrite a written line: a correction is a new event.
- `fs/library.ts` names a document written into the tree from the record it came from — a capture's
  `<host>/<path…>/<leaf>-<stamp>.md` (its address, with the query dropped and a file type replaced by `.md`), a paste's
  `<stamp>-<slug>.md`, and the frontmatter both render. Pure, because the _name_ a block prints and the _name_ a
  directory lists must be the same function, and neither may import the store.

See `../AGENTS.md` for architecture and `../../ontology.yml` for names.
