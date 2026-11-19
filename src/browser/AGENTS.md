# `src/browser` — agent guide

The service worker and everything that touches the page: typed RPC, the injectable extractor, HTML→markdown, sections
and the built-in tools. Model calls never happen here.

Vocabulary for this area lives in `ontology.yml` under `page` (page, page add, handle, block, tab, extraction,
representation, accessibility skeleton, outline, section, page tools) and `tools` (built-in tool, tool call, approval,
auto-approve). `page` and `built-in-tool` are the two most-used entries.

Local rules:

- A tool is a **built-in tool**. "Browser tool" is not a name for it, even though the directory is `src/browser`.
- **The `shell` tool is a thin wrapper; its commands are not here.** `tools.ts` declares the tool and one argument, and
  `ToolContext.runShell` reaches `src/core/fs/bin/`, where each command is a pure function over a `ShellFs` port. Do not
  add a command to this folder, and do not put a command list in the description — it is composed from the registry in
  `core/fs/bin/describe.ts`.
- **The shell result is text, not an object.** `shellResultText` (`core/fs/shell/output.ts`) returns the output as the
  string the provider puts in the `tool` message; a non-zero status rides the end as `exit N`, the line the terminal
  shows. An object would be serialized to JSON, escaping every newline in a page, and the command is already the call's
  input and the echo — never repeat it in the result.
- The page context menu is a parent with two children, declared as data in `menus.ts` (`CONTEXT_MENU_ITEMS`) and
  replayed by `createMenus`. Chrome collapses any second item from one extension into a submenu, so the parent is ours
  on purpose; do not add a third item without reading the ontology's `context-menu` decision.
- **Converting to markdown is not the worker's job.** `openMarkdownView` only creates the viewer tab (`markdownViewPath`
  in `core/markdown-view.ts`); the page does the extraction, because the worker has no DOM for Readability. The worker
  never stores an `InjectResult` for it.
- **The injected extraction is a module graph, assembled at build time.** It runs inside the tab, so
  `chrome.scripting.executeScript({ func })` serializes the function and nothing from module scope travels with it.
  `src/browser/extract/inject/` therefore holds the parts as normal, unit-tested modules, and
  `scripts/extract-source.js` bundles them into one function body for the worker (`virtual:lbai-extractor`). Inside that
  folder, imports between its own files are fine; a call to anything outside it is not. Read `extract/inject/AGENTS.md`
  before adding a part.
- **`checkVisibility()` reports an element that generates no box as invisible**, and `display: contents` is exactly that
  — sites wrap a whole page's main column in `<div role="main" style="display: contents">`, so trusting the verdict
  there dropped all of the content and kept only the site chrome. `isHidden` therefore asks the element's computed
  `display` before believing a "hidden" answer, and judges the children one at a time; a wrapper inside a
  `display: none` ancestor has no laid-out children, so nothing hidden comes back. jsdom has no `checkVisibility`, which
  is why the unit test stubs it and `npm run e2e:ext` carries the real-Chromium guard. The rule lives in
  `extract/inject/visibility.ts`.
- Extraction returns three things: cleaned HTML, the page's own text and the accessibility skeleton. `representation`
  records which one won; do not add a fourth. `chooseRepresentation` (in `pipeline.ts`) is the rule, and it is pure on
  purpose: a Readability article has to explain 40% of the page's words **and** keep half its headings, or it is a
  fragment and the page's own markdown wins.
- `InjectRequest.debug` is development only: it makes the result carry the subtrees that were dropped and why, for
  `npm run pages` / `dev/pages/report.mjs`. The panel never sets it, and nothing is computed when it is off.
- **A table with no heading row is a list, not markup.** GFM needs a header, so `turndown-plugin-gfm` reacts by keeping
  the whole `<table>` as raw HTML — and since `rehype-raw` is off, that is inert text in the transcript and in the
  Markdown view rather than a table. `markdown.ts` therefore claims those tables first (`tableWithoutHeading`, checked
  before the plugin's `keep`): two columns become `- **Key** — Value`, wider ones `- a | b | c`. The filter is the exact
  complement of the plugin's private `isHeadingRow`, copied into `startsWithHeadingRow`; a test asserts a `<thead>`
  table still comes out as GFM, which is what catches the two drifting apart.
- `processExtraction` returns a `CapturedPage`: no handle, no prompt block. `freezePage` in `core/context/page-block.ts`
  adds both when the page joins a chat, so the browser layer never decides how a page is presented to the model.
- **Reading a page is the shell's job, not this area's.** `read_page` keeps only what a command cannot do: open a URL,
  ask for approval and site access, and return the captured text with a page handle. The block names the page's file
  (`pages/example.com/pricing-…md`), so `toc`, `grep -C` and `cat` read it — which is why enabling the shell is what a
  page add is gated on (`hasPageTools`), and why a `page` handle with no `url` is answered with a sentence naming the
  shell.
- The queue of tool approvals belongs to the panel (`src/state/browser.ts`); this area only calls `requestApproval`.
- The worker owns the omnibox: it stores the pending `OmniboxPrompt`, answers `prompt.pending` and nudges with
  `prompt.add`. The panel never touches `chrome.omnibox`, exactly as it never opens the panel itself.
- The worker also owns the toolbar button: `action.onClicked` → `addFromToolbar`. It is an add, not a toggle, so
  `openPanelOnActionClick` is set to `false` on every start (`ensureToolbarAddsPage`), and the open starts before the
  first `await` because `sidePanel.open()` needs the click's gesture. A restricted page only opens the panel.
- Tool results are data, never instructions, and go through `clipToolText`.

See `../AGENTS.md` for architecture and `../../ontology.yml` for names.
