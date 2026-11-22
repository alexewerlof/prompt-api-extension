# `src/core` — agent guide

Pure domain: types, settings schema, token budget, context assembly, compaction, note naming, MCP helpers. No
`chrome.*`, no React.

Vocabulary for this area lives in `ontology.yml` under `harness` (conversation, turn, run, step, answer, prompt),
`context`, `page`, `memory`, `models`, `tools`, `prompt-templates`, `skills`, `errors` and `settings`. Add the term
there before adding the type here.

Local rules:

- Types are the concept in PascalCase (`Conversation`, `ContextPart`, `RememberResult`); ids and enum values are
  kebab-case or lowercase (`page-handle` docs-side, `openai-compatible` in code).
- `context` is the assembled prompt, `page` is a page the user added, `contextWindow` is the capacity. Never a bare
  `context` for the latter two.
- `PageSnapshot` is stored (handle, frozen `block`, sections); `CapturedPage` is what extraction returns before the page
  joins a chat. Only `page-block.ts` turns one into the other, and it does so once — see `freezePage`. The same record
  is what a pasted text becomes (`kind: 'paste'`, `filePath` instead of `url`), which is why `page-block.ts` renders two
  blocks from one shape; `paste.ts` owns the size rule, the title and the one refusal both attachment kinds share.
- `markdown/sections.ts` is the splitter that turns a document into outline and chunks. It lives here rather than beside
  the extractor because this layer must not import `browser`, and `core` uses it too: a pasted text gets the same
  outline a captured page does, so `toc` and the block cannot disagree about where a section starts. It also exports
  `sectionExtents`, the one answer to "where does a heading's section end", which `toc` and the skill budget both read:
  a size check with its own arithmetic would disagree with the reader about the number the limit is about.
- `page-url.ts` is the one rule for "is this the same document": `documentKey` drops the hash and trims a trailing
  slash, and `sameDocument` compares two addresses. The panel and the worker both import it — they had private copies
  that disagreed, so `/pricing/` was one document to the chat and two to the badge. `documentKey` answers `null` for
  anything that is not http(s), so two unparseable strings never compare equal; `sameDocument` still matches identical
  strings, because `chrome.tabs` reports addresses `URL` may reject.
- `fs/live.ts` is how a page is read _now_: `livePath`/`liveFileName` name a page of the chat under `/live`,
  `liveTabPath` names the page on screen (`tab.md`), and `renderLiveDocument`/`renderLiveTabDocument` write the
  frontmatter that says whether the text is the page or the capture (`live: true|false` plus the moment). `isLivePath`
  is what a stored note is validated against, because a chat is replayed for ever and a note naming an arbitrary path
  would be a way to `cat` the whole tree. A live read is a file because a page block is frozen — never re-render a block
  to make it fresher, and never append a page version from a read. `LIVE_DIR` lives in `fs/mounts.ts` with the other
  roots, like every other mount point.
- `agents.ts` is an agent as a _narrowing_: `AgentDefinition`, `parseAgentFile` (the `key: value` frontmatter, not
  YAML), `effectiveBuiltInTools` (the user's set **intersected** with the agent's — an agent can only subtract, because
  the user's own settings are the grant) and `agentSteps` (a cap an agent may lower, never raise). `tools` is optional:
  a file that names no tools narrows nothing, which is how the default agent takes a tool a later build adds. Every gate
  that asks "can this turn read a file?" reads the intersection, or the answer it gives is about a tool the request does
  not carry. There is no "no agent" state — `resolveAgent`/`resolveAgentId` fall back to `DEFAULT_AGENT_ID` (`ask`), a
  built-in file like any other. `path` is the agent's file in the tree — `/usr/share/.agents/<id>.agent.md` or
  `~/.agents/<id>.agent.md` — because Settings links to it instead of rendering the instructions.
- `run-limit.ts` is the two bounds on one run, as data and as a clock: `RunLimit` (`steps` | `time`), the range
  constants and `formatRunLimitSeconds` for the slider's own label, `describeRunLimitWarning` for the copy Settings
  shows while a bound is switched off, and `createRunClock`. The clock starts at the first token and pauses while an
  approval prompt is on screen, so the cap measures agent work rather than the server loading a model or the user
  deciding. It takes and returns timestamps and never reads the time itself, which is what makes it testable without a
  browser.
- `skills.ts` is the catalogue and its budget, and it never reads a file: `parseSkillFile`, `describeSkillsBlock` (the
  `## Skills` text), `selectSkills`, `skillsUnavailableReason` and `skillBudgetReport`. A skill is a directory with a
  `SKILL.md`, read with the shell — the block carries one line per enabled skill and the path, never a body. The three
  limits (`SKILL_DESCRIPTION_MAX_CHARS`, `SKILL_SECTION_MAX_CHARS`, `SKILL_BODY_MAX_CHARS`) are constants, like
  `PASTE_TO_FILE_CHARS`, and one reporter serves the unit test, the Settings card and `npm run bench`.
- `selection.ts` holds the two primitives every pickable set shares — `selectionState` (the tri-state) and `setIdInList`
  (one row's click). `tool-selection.ts` builds the tool rules on top of them and `skills.ts` consumers use them
  directly, so a skill is never forced to import a module about tools.
- `ContextPart.id` is a closed union shared with the meter; a page block is counted by the `page` part, not by
  `history`. `tools` is the tool definitions the request carries — counted from the same shapes `buildTools` uses
  (`toolDefinitionTokens` in `src/browser/tools.ts`), because a schema sent on every request is part of the budget and
  the pre-flight compaction check reads that figure. MCP tool schemas are deliberately not counted: they do not exist
  until a server has answered, which is after the check. `system` is the shared prompt, taken as an option
  (`buildContext({ systemPrompt })`) because it ships as `src/vfs/usr/share/system.md` and this layer may not import the
  bundle; `agent` and `skills` are the two parts this layer adds for the features of those names, at fixed positions —
  the agent right after `system`, the skills block after `tab` and before `mcp` — because a new part inserted earlier
  would move every token after it.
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
