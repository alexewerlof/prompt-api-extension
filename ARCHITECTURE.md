# Architecture

Why this extension is shaped the way it is. `AGENTS.md` says how to work in the repo; the area guides under
`src/*/AGENTS.md` say what each folder owns; this file says what the system _is_ and which alternatives were rejected.
The naming contract is `ontology.yml`, and every term below is spelled the way it spells it.

Two conventions used throughout:

- **As built** — what the code does today.
- **Decided** — a decision already taken. A decided item is a commitment, not a possibility; where it changes the shape
  of the code, §5 lists the migration phase that lands it.

---

## 1. What this is

A Chrome/Edge side panel that runs an agent loop against a model server the user hosts on their own machine. There is no
hosted provider, no telemetry, and no model downloaded by the extension: the user points it at an OpenAI-compatible
endpoint (llama.cpp, Ollama, LM Studio, Jan, vLLM) and everything — settings, keys, chats, captures — stays in the
browser profile.

The design target is a **small** model: a few billion parameters, 10–20 tokens/s, a 16k window, and brittle tool
calling. Almost every unusual decision below exists because of that, not because of taste.

---

## 2. The documents of one extension

Four surfaces and one worker, each a separate document with its own lifetime:

| Document             | Loaded as              | May call a model | Holds                                |
| -------------------- | ---------------------- | ---------------- | ------------------------------------ |
| `side-panel.html`    | the Chrome side panel  | yes (today)      | one chat, **claimed** by that window |
| `settings.html`      | a tab, one at most     | no               | every setting                        |
| `files.html`         | a tab                  | no               | the stored tree                      |
| `markdown-view.html` | a tab per conversion   | no               | one converted page                   |
| `ui.html`            | a tab, unlinked        | no               | the component kit                    |
| `harness.html`       | an offscreen document  | yes (decided)    | the run loop (§5)                    |
| `background.js`      | the MV3 service worker | **never**        | nothing durable                      |

Two rules follow, and both are load-bearing:

**The service worker never imports the AI SDK or React.** It is a broker: tabs, scripting, search, the side panel,
context menus, permissions, `storage.session`, and (decided) the harness document's lifecycle. Keeping it thin is not
tidiness — it is what lets the worker be woken and killed by Chrome at any moment without losing anything, because it
owns nothing.

**Only one kind of document assembles a prompt.** Today that is the side panel. The reason is not architectural purity:
the run loop needs the conversation, the pages, the settings, the tools and the provider adapter at once, and
duplicating that composition in two documents is how two copies of a prompt start to disagree. (Decided: that document
becomes the harness document — §5.)

### Channels between documents

| Channel                                   | Carries                                                         | Why                                                                                 |
| ----------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| IndexedDB (one database)                  | everything durable                                              | one store, so a projection can be derived rather than copied (§8)                   |
| `BroadcastChannel('local-browser-ai:db')` | the _name_ of what changed (`settings`, `chats`, `pages`, `fs`) | a reader re-reads the database, so a message can never be the source of stale data  |
| `chrome.runtime.sendMessage`              | RPC to the worker and events from it                            | the only way to reach `chrome.tabs`, `chrome.scripting`, `chrome.permissions`       |
| `chrome.storage.session`                  | facts whose meaning is one browser run                          | a tab queued for a panel that is opening, an omnibox prompt, a tab group id, `/tmp` |

The offscreen harness document is the one exception to the last row's spirit and the reason it exists: it has **only
`chrome.runtime`** of the extension APIs, so `storage.session`, `permissions` and `tabs` reach it as worker RPC — the
same envelope the panel uses, from a third peer. That is why `src/browser/protocol.ts` holds three flags rather than
one: the panel asks the worker, the worker nudges every surface, and the worker and the harness ask each other, and a
listener has to be able to say "not mine" by looking at a single property (`isHarnessEnvelope`).

There is deliberately **no** durable copy anywhere: no `chrome.storage.local` settings mirror, no cached conversation,
no second page store.

---

## 3. The chat is an append-only log

A conversation is not a document that gets edited. It is a sequence of immutable lines, and the transcript is a fold
over them (`src/core/log/`).

What a line records: the chat was created, retitled, given a model, given an agent, given a set of skills; a turn
started with this text, this page set and this open tab; a message started; the request that was actually sent (system
prompt, context parts, tool names); each model call and its own usage; each finished part of an answer; each tool call
and its result; the turn finished with this status; the message was retracted or reset; the chat was summarized; a page
was attached or removed.

Three consequences follow directly:

1. **An earlier turn cannot be rewritten**, because no operation could. Regenerate appends a retraction, the overflow
   retry appends a reset, compaction appends a summary. `microCompact` shrinks the _request_, never the record.
2. **Every surface reads the same history.** The transcript, the history drawer, `history.jsonl` and `transcript.md` in
   the explorer, and a reopened panel are all folds of the same rows.
3. **A run can be resumed without a live process.** The log says which step was reached and which tool results it
   already has (§5, §6).

The log is also the only record of what the model was _asked_. The system prompt is assembled from four sources and
exists nowhere else once a request is gone, so `request.sent` stores it.

---

## 4. Turn, run, step

Three words that used to be one:

- A **turn** is one prompt plus its answer — the unit the transcript groups.
- A **run** is one execution of the agent, from idle to idle. A turn usually has one run, and has more when the user
  continues an answer that hit a bound, or when the context overflows and the answer restarts.
- A **step** is one model call plus the tool calls it requested. The transcript draws these as rows and folds them into
  `Completed 3 steps in 12.4 s`.

A run is bounded by two things and either bound is a **question**, not an ending: a count of steps and a wall-clock cap
measured from the run's _first token_ (prompt processing and model loading are the server's time, and waiting on the
user pauses the clock). Neither bound can stop a single very long generation; only the provider's output cap can.

---

## 5. Where a run lives

**As built:** in the side panel. Closing the panel destroys the document and the loop with it.

That is the property this document exists to change, because it is wrong in ordinary use: a user who wants the screen
back closes the panel, and an agent that was halfway through a research loop stops. It also puts the loop in the one
document that has to be re-rendered sixty times a second.

### What Chrome permits

| Host                   | Lifetime                                                                       | Verdict                           |
| ---------------------- | ------------------------------------------------------------------------------ | --------------------------------- |
| Service worker         | killed after 30 s idle, **5 min for one request**, 30 s for a `fetch` response | cannot host a multi-minute stream |
| Side panel             | dies when closed; one per window                                               | the bug                           |
| Extension tab          | user closes it; discarded under memory pressure                                | a fallback, not the host          |
| **Offscreen document** | **no cap** except `AUDIO_PLAYBACK`; same origin, so the same database          | **the host**                      |
| Native host            | requires a separate install                                                    | out of scope                      |

Two offscreen facts shape the design:

- It has **DOM**, so the capture pipeline — which needs `DOMParser` — runs there unchanged, and a worker (which has
  neither DOM nor `DOMParser`) was never an option.
- It has **only `chrome.runtime`** of the extension APIs. So `chrome.storage.session` (which backs `/tmp`),
  `chrome.permissions`, `chrome.tabs` and everything else must be requested through the worker over messages.

And one consequence that is a gift rather than a cost: a background document **cannot ask the user anything**. A hidden
document has no gesture and no UI. So a question can only be asked by a surface that is visible, which means:

> **Every question the loop must ask is a pause in the run's state, not an `await` inside it.**

### Decided: the harness document

A non-React page, loaded by the worker with `chrome.offscreen.createDocument`, that owns the run loop, the prompt
queue's drain, compaction, the MCP clients, the tool set, the filesystem and the single write path to the log. The
worker becomes a broker and the watchdog; the panels become views.

```
panel (window 1) ─┐                          ┌─ chrome.tabs / scripting
panel (window 2) ─┼─ BroadcastChannel ─ harness ─┴─ runtime.sendMessage ─ worker
                  │   commands up        (offscreen)      RPC + events
                  └─ snapshot/deltas down      │
                                           IndexedDB (one database)
```

The alternative considered and rejected: **elect the first panel as the leader**. It needs no new manifest permission
and no new document, but it fails the requirement exactly — the leader is a document the user closes, so closing the
wrong window still stops the loop, and the choice of leader is invisible.

**One harness per browser.** `chrome.offscreen` allows one document per extension (one per profile in split mode), which
is precisely the single-writer model the log needs (§6). A second instance is prevented, and a harness that finds a live
claim refuses to run.

### Migration phases

Each phase leaves the repository building, tested and usable.

| Phase | Lands                                                                            | Proof it worked                                                          |
| ----- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 0     | this document, the packaging test, the naming terms                              | the doc test is green and the zip carries no docs                        |
| 1     | the run loop extracted behind a port, still inside the panel                     | the whole existing suite and e2e pass unchanged                          |
| 2     | run status and pauses persisted, still inside the panel                          | a reload mid-run offers Continue instead of losing the answer            |
| 3     | the loop hosted by the harness document — **landed**                             | closing the panel mid-run, then reopening, shows a finished answer       |
| 4     | one chat per window, claimed as a lease — **landed early**, ahead of the harness | a chat open in one window is blocked in the other, and taking over works |
| 5     | several runs at once, gated by a setting and warned about                        | two chats stream together; the warning is visible above one              |

Phases 4 and 5 are nearly free once 3 lands, which is why they are not separate projects. Phases 1 and 2 are independent
of each other, and 2 has landed first: the `runs` row (§6) is small, it fixes a real loss, and it is a fact the harness
will need anyway. Phase 4 landed early too, because the claim needed no separate host. **Phase 1 is done**:
`src/harness/` owns the answer's reducer, the two bounds, the request composition and the loop itself (`run.ts`), behind
a `RunPort` (`ports.ts`) whose only implementation is `bind.ts`. `src/state/chat.ts` keeps the panel's stores and its
exact export list, and delegates — which is what makes the port the thing phase 3 replaces, rather than the loop.
**Phase 2 is done too**, still inside the panel: the `runs` row is the question (`RunRow.pause`), a pause has a
deadline, an unanswered question becomes an offer to continue, and the fold reports the answer as `interrupted` rather
than `aborted` (§6).

**Phase 3 is done**, in the order that kept every slice shippable. The first slice is the document itself:
`harness.html` + `src/harness/main.ts`, registered in `vite.config.ts`, declared by the manifest's `offscreen`
permission, and created by `ensureHarness()` in the worker on install and on browser start. It boots the shared modules
and answers `harness.ping`, and it does nothing else — so the panel still runs the loop, and the only observable change
is that a document with no window now exists and can say whether it is ready. That is deliberately the smallest thing
worth shipping: it proves the host Chrome gives us can be created, can load a store, and can talk to the worker, which
are the three facts every later slice rests on.

The second slice makes that document _capable_. Its boot is the dependency order a run needs — session area, settings,
filesystem, agents, skills — and it is honest about the one thing it cannot do: an offscreen document has only
`chrome.runtime`, so the area that backs `/tmp` arrives through four worker RPCs
(`storage.session.get/set/remove/ entries`) instead of falling back to memory, which would have made scratch look
durable while it lived and died with the document. `HarnessReport.session` therefore reports which area it actually got,
and the real-extension test asserts `injected`: a transport that was installed is a claim, a transport that was chosen
is a fact. `permissions.has` is the other RPC the loop will need, for the same reason.

The third slice is the **safety net the loop move needs before it is worth making**. A promise that an answer keeps
going with no panel open is only as good as the host's ability to be there, and an offscreen document has no lifetime
cap but does vanish on a browser quit, on an update, and — the one case nothing else covers — when a creation failed
transiently with nobody watching. So the worker registers a `chrome.alarms` watchdog (permission `alarms`) that calls
the same idempotent `ensureHarness()`. It is created once, after `alarms.get`, because recreating it on every worker
wake would reset the period and it would never fire; and the alarm is the one context that runs when neither a panel nor
a document exists, which is why it is also where a `queued` run will be resumed (`§6`). The real-extension test destroys
the document and proves the recovery path recreates it.

The fourth slice is the **transport, and the test bed that makes the rest verifiable**. A `BroadcastChannel`
request/response channel (`src/harness/channel.ts`, `local-browser-ai:run`) connects the panel to the host, and it is
the one transport that works in both places this code runs: two extension documents, and two ordinary pages. The second
matters more than it sounds — `chrome.offscreen` does not exist outside an extension, so before this the only place a
second document could be checked was `e2e:ext`, once, at the end. `dev/e2e` now opens `harness.html` as a real second
page (`config.harness`), with the shim answering the panel's `getContexts` probe from the marker that page leaves, so
the cheap suite can assert on a genuinely separate document: it boots, it answers, the panel finds it, and a closed host
is honestly reported as gone (`78-harness-host`).

The fifth slice is **the loop itself moving in**, and it is done. `src/harness/host.ts` boots the run host (settings,
filesystem, agents, skills, a numbered chat, the context meter) and serves the channel; `src/harness/wire.ts` is the
protocol — a `HostCommand` up (`hello`, `open`, `submit`, `stop`, `regenerate`, `continue`, `compact`, the page and chat
actions, `flush`) and a `HostSnapshot` down; `src/state/chat-host.ts` is the panel's half, which applies snapshots to
the same stores the React tree already reads, so no component had to change. Three facts had to be made explicit for
this to be safe rather than merely working:

- **Ownership is advertised, not assumed.** `HarnessReport.ownsLog` is set by `startHost` once it is serving, and a
  panel that gets a report without it attaches to nothing and keeps the loop — a document that booted but does not serve
  is a page, and a view pointed at one would leave nobody running.
- **A document that exists but has not answered is waited for.** A panel that boots at the same moment as the browser
  finds an offscreen document before its script runs; `harness.ensure` now answers `exists` as well as `running`, and
  the panel waits up to five seconds for it rather than taking the log and handing it back. Taking it is the one failure
  with two writers, so waiting is the only direction that cannot split the log.
- **One responder per channel.** `main.ts` used to answer `ping` itself while the host answered everything, and
  `BroadcastChannel` delivers to both, so a `hello` could be answered with a `ping`'s report. The host is now the only
  server; until it is up, nobody answers, which is the safe direction.

`78-harness-host` is the scenario: the panel attaches, the host runs the turn, and — the headline — a panel closed
mid-answer comes back to a finished transcript, because the document running it never stopped. `e2e:ext` proves the same
two facts for a real offscreen document: it claims the run, and the panel and the offscreen document share the channel.

### Why the last step is one step, and not a sequence of small ones

Every remaining piece of phase 3 — the loop in the host, a pause raised with no panel open, a `queued` run resumed by
the alarm — depends on **one** thing, and it is worth stating precisely, because an earlier version of this section got
it wrong in a way that would have pointed at the wrong fix:

**The storage layer is already safe for concurrent appends.** `appendChatEvents` reads the header and writes the new
lines inside a **single** `readwrite` transaction over `['chats', 'events']`, and IndexedDB serialises overlapping
`readwrite` transactions across every document in a profile — the same property `changeMeta` relies on. So `seq` cannot
collide, and two documents appending at once is not a structural corruption. (The per-document chain in
`persistChatEvents` orders one document's own writes; it is not what protects the column.)

**What breaks is meaning, not structure.** Two live runs on one chat each call the model, each run its tools, and each
write their own `turn.started`, their own parts and their own `turn.finished` for the _same_ answer. The fold is
append-only and has no conflict resolution, so it renders both — a chat that is two conversations interleaved, and a
bill for two model calls plus duplicated tool side effects. Fencing fixes that; merging cannot.

That is why the log wants **one writer for every line** — `chat.created`, `turn.started`, `page.attached`, `chat.model`,
and the parts of an answer — and why the handover is all-or-nothing: the host takes the conversation store, the run, the
queue and every append; the panel becomes a fold plus a stream, with its action functions sending commands. Half of it
is a semantic-corruption bug, so it lands as one reviewed change rather than as a series of green commits that each look
harmless.

**And because the append is atomic, a fence is sufficient in the meantime** (§6): a window that may not write can be
told so per append rather than per heartbeat, which is what closes the residual hand-over race without moving anything.

---

## 6. The run as a state machine

**As built (phase 2):** a `runs` row per chat, written by whichever document is running the loop, with a status that
says who has to act next, and a `pause` that names the question:

```text
running ──▶ idle
   │
   ├─▶ paused{approval}      a tool call needs a yes
   ├─▶ paused{site-access}   a tab needs a grant
   ├─▶ paused{run-limit}     the step or time bound asked for more
   └─▶ paused{queue}         the user pressed Stop with prompts queued

running, read by a document that did not write it ──▶ interrupted (offer Continue)
```

`interrupted` is deliberately not a stored status: nobody can write it while dead. It is what a `running` row means once
a later reader finds it, which is why the fold reports the unfinished answer as `interrupted` rather than `aborted` —
the user never pressed Stop, so Continue is a legitimate offer (`src/core/run-pause.ts` holds the union, the deadline
and the wording).

Four rules make pauses survivable:

1. **A pause is a row, not a promise.** A panel renders it; with no panel open, the worker paints the action title and
   raises a notification, and the panel shows the same box when it opens. The row is only spent when the user answers
   it, so a question survives a reload, a closed panel and a crash.
2. **A pause has a deadline.** An approval or a grant nobody answers resolves as a denial with a sentence the model can
   act on, because a run parked for a day is indistinguishable from a hang.
3. **Resume never restarts a step that finished.** `continueRun` replays completed tool calls from the transcript and
   appends to the same bubble, and `toModelMessages` drops a tool call that has no result. That machinery exists today;
   the harness reuses it for `interrupted` as well.
4. **Nothing is resumed at boot by the harness itself.** `running` becomes `interrupted` (offer Continue), `queued`
   resumes, `paused` waits. The harness owns no work at start, which is what makes a crash cost a step boundary and
   never a lost answer.

Phase 2 is done inside the panel: the row, the deadline, the offer and the `interrupted` status are all in place, and
`76-run-interrupted` / `77-run-pause-approval` are the two halves as tests. What is left is phase 3 — moving the writer
of the row, and the loop, into the harness document.

### Why the prompt cache makes this cheap

A provider caches the prompt prefix. Resuming after a step boundary re-sends the same prefix plus a tool result, so the
expensive part — prompt processing — is already paid. This is also why nothing generated (a date, the open tab) is ever
appended to the system prompt: any byte that changes between two turns of one conversation throws the cache away, which
is why the open-tab note rides its own user message instead.

### One chat, one window

A chat is open in **one window at a time**. A second window that asks for it is shown who holds it, not a live copy of
the same conversation.

This reverses an earlier decision to let two windows be two live views of one run. That version costs more than it is
worth: every surface has to apply a delta stream in order (with a resnapshot on a gap), the queue and the composer state
have to be reconciled between two documents, and a run would still need one writer — so the second view buys the user
nothing they cannot get by looking at one window. Two views of one chat is a feature nobody asked for, paid for in the
one part of the app where a mistake loses the user's answer.

Four rules, and the first two are what make it safe rather than annoying:

1. **A claim is a lease, not a flag.** Chrome destroys a side panel without an event — its window closes, the browser
   crashes, the extension reloads — so a chat marked "owned by window 3" would stay locked for ever. The holder
   refreshes `at` on a heartbeat, and a claim whose heartbeat has gone stale is free. The row is a `meta` key
   (`chat-claim.<id>`) written by the panel today and by the harness once it exists, because the harness is the one
   process that outlives every window.
2. **The blocked window can take over.** It names the window that holds the chat and offers one button that releases it
   there and claims it here. Without it, a chat held by a window on another virtual desktop is unreachable, which is a
   worse failure than the one the lock prevents. Taking over is not silent: the losing panel is told, and its composer
   stops being the one that sends.
3. **Booting quietly avoids the question.** A window that restores to a chat another window holds opens a fresh chat
   instead, with no dialog. The claim only ever blocks an **explicit** choice — a click on that chat in the history
   drawer — which is the moment the user means it.
4. **Closing a panel releases the chat, not the run.** The run keeps streaming and can be watched from the window that
   takes the chat next, because the run does not live in a window (§5). Until the harness exists, a run still dies with
   its panel, so this rule becomes true in phase 3 and is written down now so the behaviour does not quietly become
   permanent.

The claim lives beside the chat, not in it: `ui.state` is the chat a window was showing, and the claim is which window
is showing it now. Neither is a fact about the conversation, so neither belongs in its log.

**A hand-over mid-run is the case that taught this section the most**, and the report is worth keeping: the user retried
an answer in one window, took the chat over in another _while it streamed_, and saw nothing move; taking it back left
the chat "halted" with the transcript and the log disagreeing. Three things had to be true and none was:

- **The winner must read the log, not its own copy.** A take-over is precisely the moment a window's in-memory
  conversation is known to be stale — it was refused the chat, so anything it holds predates the other writer. So
  `takeOverChat` always loads, even when the chat is already on screen; the "already open" shortcut is the bug.
- **The loser's stop must not be a Stop.** `stopRun('handover')` exists so the answer is recorded `interrupted`
  (`continueRun` refuses `aborted`), which is what makes Continue a legitimate offer in the window that took over. And
  because an abort reaches the loop through **two** exits — the stream throwing or the stream simply ending — one
  `stopStatus` decides the word for both; letting each exit decide made the same gesture record `aborted` or
  `interrupted` depending on timing.
- **The loser must write nothing after losing.** It parks its queue rather than draining it, records no `paused{queue}`
  row and runs no compaction, because the log may no longer be its to append to. That is also the honest limit of the
  current design: until the harness owns the loop, a losing document can still flush the `turn.finished` it had already
  queued, so the fold's last word for that message depends on which document's write landed second. One writer (§5)
  removes the race; `79-takeover-mid-run` therefore asserts what is deterministic — the winner shows the folded log, the
  answer is offered as interrupted, and Continue finishes it — and not the ordering.

**Two details are the whole implementation, and both were learned the hard way.**

- **The check and the write are one transaction.** Reading "the row is free" and then writing is two operations, and two
  windows doing that in the same moment both conclude the chat is theirs. `changeMeta` performs the whole
  read-decide-write inside one IndexedDB `readwrite` transaction, which the browser serialises across every document in
  the profile — the same property `allocateChatId` relies on so that two windows cannot be handed the same chat number.
- **A panel that still holds its chat stays silent when it hears about a claim.** The first version had the heartbeat
  announce itself, and the announcement make the other panel refresh and announce back: a broadcast storm in which each
  side kept overwriting the other's row, so the loser sometimes won. Now an announcement is a _check_ for everyone but
  the writer, and a refresh of one's own row says nothing at all.

The window's own identity is `t<tab id>` when the panel is a tab — the fallback when the side panel cannot be shown —
and `w<window id>` otherwise, because two panel tabs in one window are two places and only the window is shared.

---

## 7. The page

Capture once, describe it in a few dozen tokens, read it with the shell.

**Capture happens once, in the page.** `chrome.scripting.executeScript({func})` serializes the function with
`toString()`, so the extractor is authored as modules and bundled into one function body at build time
(`virtual:lbai-extractor`). It returns cleaned HTML, the page's own text and an accessibility skeleton.

**A representation is chosen, not assumed.** Three candidates compete on coverage: our own content region, the page's
cleaned markdown, and the skeleton. A region must explain at least 40% of the page's words and keep half its headings,
or it is a fragment; a control-heavy shell prefers its skeleton. The region scorer runs on the _cleaned_ markup, so it
needs no browser and is testable in jsdom. `npm run pages` replays real captures through the real pipeline — tune
constants there, not against one page.

**The block is frozen at capture and never re-rendered.** A few dozen tokens naming the page, its URL, the file it is
read at, its size, its outline, and the commands that read it. Re-rendering a block would rewrite a past turn and throw
away the provider's cache.

**Reading is a shell command, not a tool.** `toc` prints headings, `toc -s "## X"` one section, `grep` searches, `cat`
prints as much as fits. One grammar the model already knows, and one tool surface instead of a reader with four modes.
`read_page` keeps only the thing a command cannot do: open a tab, wait for it, and ask for a site the user has not
granted.

**A page is never added behind the user's back.** Every add is an explicit gesture — the context menu, the toolbar
button, the composer's add button, the omnibox — and each has a different way to obtain permission (`activeTab` for the
gestures, an origin grant for the panel's button).

**A capture is a record; the files are views of it.** `~/.local/share/pages/<host>/<path>-<stamp>.md` and
`/var/chats/<id>/pages/…` are rendered when a directory is listed, so two surfaces cannot disagree about a file, and a
directory exists exactly because a record does.

---

## 8. The filesystem

The model works in a POSIX-shaped tree rather than through a growing set of tools. Not nostalgia: an SLM has read
`ls -l`, `No such file or directory` and `drwxr-x---` millions of times, so one listing answers "what can I read here
and may I write it" in a shape it does not have to be taught. Adding a capability then means adding a mount or a file,
not a schema.

Three layers, in dependency order:

1. `src/core/fs/` — pure: what a path is called, what a mode means, POSIX errors with the C library's own wording,
   `ls -l`'s padding, frontmatter, and the shell's parser.
2. `src/vfs/` — the tree mirrored in source: one folder per mount, the mount table, the shipped documents. It may import
   `core` and never `state` or `platform`, so a renderer takes records and returns strings.
3. `src/state/fs/` — storage and reading: the in-memory dent tree, the API, and one file per mount.

Roots carry one meaning each — _how long will this still be here_: `/usr/share` ships with the build, `/home/user` is
the user's, `/var/chats` is one chat, `~/.local/share/pages` is shared, `/tmp` is the browser session, `/proc` is
rendered from what the browser reports.

Four rules that are easy to get wrong:

- **A provider renders; it does not store.** `/etc/passwd`, a chat's `transcript.md` and a page's file are built on
  read. Nothing is written at capture time, which is why two surfaces cannot disagree.
- **A rendered file is dated by its source, or it says `-`.** A read time would make every row claim it changed at the
  same instant, which is wrong about all of them.
- **A large projection states its size and defers its text.** Listing a chat's directory must not fold the chat.
- **A mode describes the model, not the user.** `user` is the browser's own surface and skips every check; `lm` is an
  ordinary account in group `agents`. A file the model must not modify is one it has no bits on — that is the mechanism
  that keeps `~/system.md` out of reach.

**One database, and no migration.** Chats, logs, pages, queues, settings, `/tmp` and the stored tree are rows in one
IndexedDB database (`src/state/db/`). Nothing has shipped, so an older database is rebuilt rather than upgraded: one
schema, no compatibility branches.

`chrome.storage.session` is the one exception, and it is not data: a tab queued for a panel that is about to open, an
omnibox prompt with a two-minute life, a tab group id, the rows of `/tmp`. Their meaning is one browser run, so a
durable store would resurrect ids from a browser that closed.

---

## 9. The prompt and the budget

The request is assembled in a fixed order, and **the order is the design**:

```text
system → environment → open tab → agent → mcp → skills → summary → archived pages → history
```

Two properties matter more than any individual part:

- **The prefix only ever grows at the end.** A part inserted earlier moves every token after it and discards the
  provider's cache. Parts that describe something that changes constantly (the open tab) ride the newest user message
  instead of the system prompt.
- **Nothing is in the prompt unless it is needed now.** A page is a handle and an outline, not its text; memory is a
  directory the model reads; a skill's body is read with `toc`. The block cost of each shape is measured by
  `npm run bench` before it changes.

Tool **definitions** are invisible to the context meter while still costing tokens, which is why tool descriptions are
terse and tool results carry the substance.

---

## 10. Rendering

Assistant markdown is rendered by Streamdown, which handles unterminated markdown while streaming. It ships no CSS: it
emits Tailwind utilities, so Tailwind exists in this project to style exactly that, and the app's own CSS stays
unlayered so it wins.

Two decisions are security rather than taste:

- **`rehype-raw` is never enabled.** Raw HTML in an answer stays inert text. Passing `rehypePlugins` replaces the whole
  default list, so it is built on the defaults rather than re-listed.
- **The highlighter is ours** (lowlight over seven grammars) rather than Shiki, which used to ship 313 lazy grammar
  chunks and an unused wasm engine: 24 MB of a 35 MB package. An unsupported fence renders plain rather than guessing.

Math is the one lazy chunk, because most answers have none.

---

## 11. Memory, agents and skills

**Memory is a directory, not a subsystem.** `~/memory` holds one `.md` file per fact. There is no store, no injection
and no ranking: nothing is in the prompt unless the model reads it, and the shell is the reader. `remember` is the
model's only write, it takes text alone, and it names the file itself — so it cannot reach `~/system.md`, and a page
that fools the model into one write cannot gain permanent instruction authority.

**An agent narrows the harness and can never widen it.** It is a paragraph appended to the shipped prompt plus,
optionally, a subset of the built-in tools. The effective set is the user's set _intersected_ with the agent's, so an
imported file cannot grant a tool, an approval or a step cap. There is no "no agent" state: `Ask` is a file like any
other and is the default.

**A skill is a document the model reads.** Only its catalogue — id, clipped description, path — reaches the prompt; the
body is read with `toc`, exactly as a page is. `allowed-tools` in its frontmatter is ignored, because a document may not
grant a capability. A skill's sizes are a prompt budget, and they are constant because a 16k window is the design
target.

**The system prompt is a file the build ships.** Not a setting, because it states what the code expects the model to do;
a stored copy could only be a stale second answer. The user's own instructions live in `~/system.md` and are appended,
read once at the start of a run.

---

## 12. What may leave the browser

The extension talks to two kinds of endpoint, both chosen by the user in Settings: a model server and, optionally, MCP
servers. It also sends a search query to the user's default engine when the model asks for a search, exactly as if the
user had typed it.

Four rules, each with a mechanism rather than a promise:

| Rule                                                             | Mechanism                                                                                                                          |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Nothing is reachable until the user grants it                    | no `host_permissions` at install; one origin at a time, from a gesture; every grant listed and revocable in Settings → Site access |
| A credential is spent only at an endpoint that proved it answers | a keyless `GET {base}/models` before the key rides along, skipped only for https and loopback                                      |
| Rendered output cannot originate a request                       | `rehype-raw` off; link clicks open a tab rather than navigating                                                                    |
| Untrusted text is data, and says so                              | a page block states it in its own footer; tool results and MCP output are data; the model cannot write `~/system.md`               |

**A hidden harness document is a new channel holder** and must be described as one: it holds the key in memory for the
life of the browser session and can reach the provider without a visible surface. It is not a new _destination_ — the
destinations are still the servers the user configured — but it is a new place a credential lives, and the privacy copy
says so.

The one open gap is documented in `.agents/skills/privacy-security/SKILL.md`: an image in rendered markdown is fetched,
so a fooled model can use one as a beacon. The fix is a per-surface image policy, not a global CSP.

---

## 13. Invariants

Each is a promise the code is expected to keep. `AGENTS.md` links here rather than restating them.

1. One database, and no migration: a schema change is additive and keeps every row; only a version the code declares
   breaking is rebuilt.
2. A chat is an append-only log. A new fact is a new line; nothing rewrites one.
3. A page block is frozen at capture and never re-rendered.
4. A page joins a chat only from an explicit user gesture.
5. The system prompt is a shipped file, not a setting, and no agent may remove a line of it.
6. An agent and a skill may only subtract or describe; neither may grant.
7. Tab access is `activeTab` for the gestures and one origin at a time from the panel; the manifest grants no host at
   install, loopback included.
8. The model's only write outside a chat is `~/memory`, and it names the file itself.
9. Untrusted content is rendered as text: `rehype-raw` stays off.
10. The service worker imports neither the AI SDK nor React, and owns nothing durable.
11. Exactly one document assembles a prompt, and exactly one writer appends to a chat's log.
12. Every question the loop asks is a pause that survives its host.
13. The prompt prefix only grows at the end, so the provider's cache survives a turn.
14. A run is bounded by steps and by time, and either bound is a question rather than an ending.
15. A chat is open in one window at a time, and the claim is a lease that a live panel keeps and any window may take
    over.
16. There is one offscreen harness document per profile, created idempotently: a probe first, then one shared creation
    promise, because Chrome refuses a second and two woken messages can arrive at once.
17. The run host is repaired, never assumed: an alarm (the one scheduler that outlives a killed worker) recreates it,
    and it is created once rather than on every wake, because recreating a periodic alarm resets its period.

---

## 14. Alternatives considered and rejected

| Alternative                                         | Why not                                                                                                                                                                                                                                        |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep the loop in the panel and warn the user        | The panel is closed for ordinary reasons — screen space — and a warning is not a fix                                                                                                                                                           |
| Host the loop in the service worker                 | Chrome kills a request after 5 minutes and a `fetch` after 30 seconds                                                                                                                                                                          |
| Elect the first panel as leader                     | The leader is a document the user closes                                                                                                                                                                                                       |
| A hidden extension tab as the host                  | Users close tabs; tabs are discarded under memory pressure                                                                                                                                                                                     |
| Two panels, two writers, merge later                | Append-only plus fold has no conflict resolution; the invariant has to be one writer                                                                                                                                                           |
| Two live views of one chat in two windows           | Every surface would apply a delta stream in order, reconcile a queue and a composer, and still need one writer — complexity in the place where a mistake loses an answer, for a feature nobody asked for. Replaced by one chat per window (§6) |
| A vector index or an embeddings model for retrieval | Costs a second model and a second cache, and the tree plus `toc`/`grep` answers the same questions                                                                                                                                             |
| Summarize on every turn                             | Each summary is a model call on a 15 tok/s machine, paid again whenever the prefix changes                                                                                                                                                     |
| Put the page's text in the prompt                   | It is paid on that turn and on every turn after it                                                                                                                                                                                             |
| Migrate the database between versions               | Compatibility branches for shapes nothing can produce any more. An additive change needs none, and a genuinely breaking one is rebuilt                                                                                                         |

---

## 15. Where things are

| Path                | Owns                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `src/app`           | the side panel: transcript, composer, menus, history                                                             |
| `src/settings`      | the Settings page                                                                                                |
| `src/files`         | the explorer and the terminal pane                                                                               |
| `src/markdown-view` | the converted-page viewer                                                                                        |
| `src/ui`            | the component gallery                                                                                            |
| `src/styles`        | tokens and the component kit                                                                                     |
| `src/core`          | pure domain: types, settings schema, budget, prompt assembly, compaction, log, fs                                |
| `src/vfs`           | the tree mirrored in source, one folder per mount — the shipped prompt, agents and skills live under `usr/share` |
| `src/providers`     | the AI SDK adapter, the model catalog, discovery, error mapping                                                  |
| `src/browser`       | the service worker, the typed RPC, the injectable extractor, the built-in tools                                  |
| `src/state`         | stores, the database, the run loop, the composition root                                                         |
| `src/harness`       | the parts of a run that need no panel: the answer's reducer, the loop, and the offscreen document's entry point  |
| `src/platform`      | `chrome.*` availability, permissions, storage, network rules                                                     |
| `src/types`         | ambient declarations for the build-time virtual modules                                                          |
| `ontology.yml`      | the naming contract: one term per concept, with its code ids and UI strings                                      |

Names come from `ontology.yml`. The five that are confused most: **conversation** is the stored chat and **Chat** is it
as the user sees it; **turn** is a prompt and its answer, **run** is one execution of the agent and **step** is one
model call; **context** is the assembled prompt and **context window** is the capacity; a **built-in tool** is ours and
an **MCP tool** is remote; **Settings** is both the UI and the code word.
