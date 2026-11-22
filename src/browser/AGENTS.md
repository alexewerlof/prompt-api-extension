# `src/browser` — agent guide

The service worker and everything that touches the page: typed RPC, the injectable extractor, HTML→markdown, sections
and the built-in tools. Model calls never happen here.

Vocabulary for this area lives in `ontology.yml` under `page` (page, page add, handle, block, tab, extraction,
representation, accessibility skeleton, outline, section, page tools, live bridge, live page, toolbar badge, page
update) and `tools` (built-in tool, tool call, approval, auto-approve). `page` and `built-in-tool` are the two most-used
entries.

Local rules:

- A tool is a **built-in tool**. "Browser tool" is not a name for it, even though the directory is `src/browser`.
- **The injected code is assembled at build time.** `extract/inject/` and `live/` are module graphs that
  `scripts/extract-source.js` bundles into one self-contained function each (`virtual:lbai-extractor`,
  `virtual:lbai-live`), because `executeScript({ func })` serializes the function and nothing from module scope travels
  with it. Imports _between_ the modules of one entry are fine and are the point; a reference to anything outside it is
  not. `live/` imports the extractor so the bridge is self-sufficient, and the message names in `live/messages.ts` are
  shared with the worker so the two sides cannot disagree about a flag.
- **`live/` is a listener, not extraction.** It stays for the life of the document, is idempotent on a `globalThis`
  token, and reads nothing until `live.ping` or `live.extract` arrives. Do not give it a timer, a cache of page text, or
  a second message shape.
- **The badge is derived and two-channelled.** `badge.ts` holds the rule and the five specs; `paintBadge` takes all
  three facts (`readable`, `live`, `member`) so a call site cannot state one and forget another. Colour is the script,
  symbol is the chat — never collapse them, and never word a tooltip as if one implied the other. The fifth state is
  neither: an unreadable page is a grey dash, which is not one of the two symbols and not one of the two colours. **Do
  not disable the action** for it — `action.disable` also stops `action.onClicked`, and on exactly those pages that
  click is how the panel opens. `paintBadge` sets the badge and its tooltip, and nothing else. `probeBridge` asks the
  tab _and_ requires the answer to name the tab's own address; a listener that outlived its document must never light a
  green. Membership is pushed by the panel (`tab.live.refresh` carries the chat's URLs, kept in session storage), never
  guessed here. A `changeInfo.url` with no new document is a route change: it repaints, because membership can change
  where presence cannot.
- **The RPC also answers for the run host, which has no `tabs` API.** `tabs.list` exists so `/proc/tabs` is not an empty
  directory in the offscreen document that runs the model: the harness can read only `chrome.runtime`, so it asks the
  worker, and both sides describe a tab through `describeOpenTabs` (`vfs/proc/tabs.ts`). One mapper, because
  `/proc/tabs` is a file the model compares between two reads — a tab that reads one way in the panel and another in the
  harness would be two answers to "which pages are open". The same reason the four `storage.session.*` operations exist.
- Extraction returns three things: cleaned HTML, the page's own text and the accessibility skeleton. `representation`
  records which one won; do not add a fourth.
- **The RPC throws; the two boot-time drains answer empty.** `callBackground` keeps a missing worker a failure
  (`AppError('unsupported')`), because an add, a `url` read or a focus has nothing sensible to do without one.
  `takePendingPages` and `takePendingOmniboxPrompt` are the exception and ask `hasBackgroundWorker()`
  (`src/platform/chrome.ts`) first: they run during `bootstrap()`, which must never be stopped by a request, and
  "nothing is queued" is the truth on a page that has no context menu, no toolbar button and no address-bar keyword. Do
  not widen the exception — a caller that can do without an answer chooses that itself.
- **The `shell` tool is a thin wrapper; its commands are not here.** `tools.ts` declares the tool and one argument, and
  `ToolContext.runShell` reaches `src/vfs/bin/`, where each command is a pure function over a `ShellFs` port. Do not add
  a command to this folder, and do not put a command list in the description — it is composed from the registry in
  `vfs/bin/describe.ts`.
- **The shell result is text, not an object.** `shellResultText` (`core/fs/shell/output.ts`) returns the output as the
  string the provider puts in the `tool` message; a non-zero status rides the end as `exit N`, the line the terminal
  shows. An object would be serialized to JSON, escaping every newline in a page, and the command is already the call's
  input and the echo — never repeat it in the result.
- The page context menu is a parent with two children, declared as data in `menus.ts` (`CONTEXT_MENU_ITEMS`) and
  replayed by `createMenus`. Chrome collapses any second item from one extension into a submenu, so the parent is ours
  on purpose; do not add a third item without reading the ontology's `context-menu` decision.
- **Converting to markdown is not the worker's job.** `openMarkdownView` only creates the viewer tab (`markdownViewPath`
  in `core/markdown-view.ts`); the page does the extraction, because the worker has no DOM. The worker never stores an
  `InjectResult` for it.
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
- Extraction returns three things from the page — cleaned HTML, the page's own text and the accessibility skeleton — and
  `pipeline.ts` picks between **three candidates**: our own **region** (`region.ts`), the whole page as cleaned
  markdown, and the skeleton. `representation` stays three values (`article`/`app`/`text`) because a region that wins is
  still an `article`; `RepresentationChoice.source` records which candidate actually won, so the report can mark the row
  that produced the text. `chooseRepresentation` is pure on purpose: a candidate has to explain 40% of the page's words
  **and** keep half its headings, or it is a fragment and the page's own markdown wins. A region must also clear a prose
  floor (120 words, `MIN_REGION_WORDS` shared with `region.ts`) or a control surface's main column beats its own
  skeleton. A region that holds essentially the whole page is **not** refused: comparing it with the page hid the case
  where the region is right and a narrower candidate is partial, and a Wikipedia article lost its infobox to that.
- **The page's menus are a section, not content.** `inject/navigation.ts` collects `{ title, url }` for the links the
  page offers to other pages — a docs tree, a chapter list, a site menu — and `pipeline.ts` appends them under
  `## Site navigation` at the end of the document. Three rules hold it together: it reads the **live** DOM, because a
  dropdown's links are `display: none` and `isHidden` would drop exactly the menu a reader has to click; it **ranks**
  menus (richest on-site menu first, a menu that mostly leaves the host last, at most sixteen links each) so a language
  switcher cannot fill the budget before the site's own map; and it goes **last** because `cat` prints what fits, so a
  long page loses its menu rather than its answer. It never enters the region score — a sidebar of forty links would win
  it — which is why it travels beside `html` rather than inside it.
- **The region is scored on the cleaned markup, not the live DOM.** `cleanMarkup` has already removed `nav`, `aside`,
  forms, buttons and everything the page reported invisible, so what reaches `chooseRegion` is content-shaped and needs
  no browser: prose blocks vote for their parent and half for the grandparent, a link-dense block is an index rather
  than prose, and a declared `<main>`/`article`/`role="main"` wins when it holds a real share of the page. It returns
  the element plus the selector it chose, which is what lets a bad choice be found in the DOM instead of guessed at.
- **The title heads the document, not just the record.** `withTitle` (`core/markdown/title.ts`) puts it back as the
  first heading after the representation is chosen, preferring the page's own `<h1>` over the tab's title (which carries
  the site's name) and collapsing repeats, so a sticky header cannot put the page name in the outline once per section.
  Without it `toc` had no `#` line to print and `toc -s "# …"` had nothing to ask for.
- **Page chrome is judged on the live element.** `class`/`id` are where the banner hints live, and the clone keeps
  neither, so `cleanMarkup` decides `isBoilerplate` while walking the live tree — the same reason `isHidden` is decided
  there. A rule that reads the clone for those attributes is dead code.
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
