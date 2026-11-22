# `src/harness` — agent guide

The part of a run that does not need a panel. It holds the answer's reducer, the two bounds, the request composition and
the run loop itself; `src/state/chat.ts` keeps the panel's stores and delegates to it (`ARCHITECTURE.md` §5). `main.ts`
is the entry point of the **harness document** — `harness.html`, loaded by `chrome.offscreen` from the worker — and that
document is now **the run host**: it owns the chat, runs the turn, appends the log and holds the queue, so closing the
panel costs a view and never the work. Every panel that can reach it is a replica of its snapshots (`host.ts`,
`wire.ts`).

The rule for this folder: **it may import `src/core`, `src/providers` and `src/harness`, and it may never import a
store, a component, or anything that touches `document`.** That is what makes it usable from a document that has no UI.
**Two files are the exception, and both say why in their header:** `bind.ts` is the adapter that names today's stores,
and `main.ts` is the document's composition root — the same job `src/app/main.tsx` does for the panel. Nothing else here
may import `src/state`, `src/browser/tools` or `src/vfs`.

## What is here

| File              | Owns                                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.ts`         | the harness document's entry: boot the shared modules, answer `harness.ping`, and hand the document to the host. **The second exception to the rule above**                |
| `host.ts`         | the run host: boot in dependency order, own the chat, serve every `HostCommand`, and push a `HostSnapshot` whenever a store moves. **The third exception**                 |
| `wire.ts`         | the protocol: `HostCommand` up, `HostSnapshot`/`HostUpdate` down. Pure types, so both documents and a test can name them                                                   |
| `channel.ts`      | the panel ↔ host wire: a `BroadcastChannel` request/response transport that works in an extension and in two ordinary pages alike                                          |
| `session.ts`      | `/tmp`'s area in a document that has no `chrome.storage.session`: a `KeyValueStore` over the worker's RPC, installed before the tree loads                                 |
| `stream.ts`       | one answer, one event at a time: which part a delta belongs to, when a part becomes a log line, what a step's usage adds up to, and how the provider's totals replace them |
| `limits.ts`       | the two bounds on a run — the stop conditions, and which bound the offer must name                                                                                         |
| `ports.ts`        | the `RunPort` contract and the shapes it publishes (`RunState`, `ContextSnapshot`, `RunMcpBundle`, `TurnSelection`), plus the `RunHost` a document passes in               |
| `request.ts`      | resolving the model, composing the prompt (`buildContext`), the meter, and the `request.sent` facts — one assembled request over a port                                    |
| `run.ts`          | the loop: `startTurn`, `runTurn`, `drainQueue`, `summarize`/`maybeAutoCompact`, the throttle, the clock, the log order                                                     |
| `bind.ts`         | the in-process adapter: a `RunPort` over today's stores, and the **only** file here that may import one (with `main.ts`)                                                   |
| `stream.test.ts`  | the reducer and the usage rules, with a fake `StreamHooks` and no model                                                                                                    |
| `limits.test.ts`  | the bounds, with the real run clock and no SDK call                                                                                                                        |
| `channel.test.ts` | the transport: reply matching, the timeout that makes a missing host an answer, and a handler that throws                                                                  |

## Rules

- **The harness document is created by the worker, and it is idempotent.** `ensureHarness()` in
  `src/browser/background.ts` probes `chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })` (then
  `offscreen.hasDocument`) and creates `harness.html` only when there is none, through one shared promise so two callers
  in a tick cannot both call `createDocument`. It runs on `onInstalled`, `onStartup` and the `harness.ensure` RPC.
  `harness.ping` is what distinguishes "the context exists" from "its script has booted".
- **A document that exists is not a document that is ready.** The page is created before its script runs, so `ready` is
  a field of the report rather than an assumption, and a boot that throws leaves it false instead of failing the worker.
  `report.session` says which area `/tmp` actually got (`chrome`, `injected`, `memory`), because "the transport was
  installed" is a claim and "the transport was chosen" is a fact — the offscreen document must report `injected`.
- **Two transports, one answer.** The worker asks over `runtime.sendMessage` (the `HARNESS_FLAG` envelope) and the panel
  asks over `BroadcastChannel` (`channel.ts`). Both return the same `HarnessReport`. Two, because neither works
  everywhere: `runtime` is absent outside an extension, and the offscreen document has only `chrome.runtime` — while the
  channel is what the e2e harness can also use, where there is no worker at all. Do not collapse them into one.
- **One responder per channel.** `BroadcastChannel` delivers to _every_ listener, so two servers for one channel mean a
  request is answered twice and the caller takes whichever arrives first. `main.ts` used to answer `ping` while
  `host.ts` answered everything, and a `hello` came back as a `ping`'s report — which is why `main.ts` now serves
  nothing. Until the host is up, nobody answers, and a panel that cannot reach a host stays the writer.
- **Ownership is advertised, not assumed.** `HarnessReport.ownsLog` is set by `startHost` the moment it serves (before
  the report it carries is captured), and a panel that gets a report without it keeps the loop. A document that booted
  but does not serve is a page; a view pointed at one would leave nobody running the chat.
- **A document that exists but has not answered is waited for.** `harness.ensure` answers `exists` as well as `running`,
  and `attachToHost` waits up to five seconds for a document that exists to boot. A panel that took the log in that
  window and handed it back a moment later would have had two writers in between — waiting is the only direction that
  cannot split the log.
- **The host boots the tree with `initFilesystemState`, never `initFilesystem`.** The stateful boot reconciles one
  directory per chat and subscribes the tree to the open chat, which is what makes `defaultCwd()` answer `/var/chats/7`
  instead of `/tmp`. With the plain boot, every `File:` line in every page block pointed at a directory the shell was
  not in, and the model answered "No such file or directory" about a page the chat held.
- **`/proc/tabs` is asked of the worker.** The harness has only `chrome.runtime`, so `refreshOpenTabsRemotely()`
  (`state/browser.ts`) fetches the listing over the `tabs.list` RPC, using the same `describeOpenTabs` mapper the panel
  uses — one mapper, because `/proc/tabs` is a file the model compares between two reads. It is refreshed at boot and
  before every command that can start a run (`submit`, `continue`, `regenerate`), and never on a timer.
- **A missing host is a timeout, not a hang.** `askRun` bounds every question (`5 s` by default) and `runHostStatus`
  answers `null` instead of throwing, because a `BroadcastChannel` has no notion of a receiver: a message to nobody is
  simply unheard, and a click that waits for ever reads as a broken button.
- **A command is matched to its reply by id.** Two questions in flight is normal (a click and a boot probe), so the
  pending map is per-document and keyed by id — never one shared slot.
- **Boot order is a dependency order.** Session transport → settings → filesystem → agents → skills, and nothing may be
  moved: a tree loaded before the transport is the in-memory tree, and a catalogue read before settings is the wrong
  catalogue. `ready` is only set after all five, so it means "a run could start here".
- **`chat.ts` keeps its export list; the loop delegates.** `src/state/chat.ts` still owns the panel's stores and every
  action the app calls. It builds one `RunPort` (`createRunPort({ … })`) over those stores and passes it to `run.ts`.
  The arrow is one-way — `chat → harness` — so `bind.ts` must never import `chat.ts`.
- **The port is the seam, so a new effect goes on it.** Reading a store, asking the user, opening a tab, running a
  command: all of it is a `RunPort` method, and `bind.ts` is where it is wired. A harness function that reaches for a
  store directly is a bug, and phase 3 will have to undo it.
- **A question the run waits on is a row, not an `await`.** `recordPause` writes `paused{pause}` before the loop waits
  and `recordRunning` takes it back after (`core/run-pause.ts` owns the union, the deadline and the wording). An
  approval is the loop's own pause; a site grant is reported by the document that raises the box
  (`noteSiteAccessPause`), because only it knows whether Chrome had to be asked at all. A row whose host died is the
  offer to continue — the loop clears it with `setInterrupted(null)` at the start of every run.
- **A Stop parks the queue, and the row says so.** `finally` records `paused{queue}` when the queue is paused and no
  bound offered anything, so a reload explains why the chat is waiting rather than showing an idle chat with prompts in
  it. `offered` is declared outside the `try` for exactly that check.
- **A part is a line when it stops growing.** A delta extends the last part (or starts one); a tool call, a finished
  reasoning trace and the end of the run each close one. Everything before a tool call is logged _before_ the call is
  pushed, which is why the log's indices match the transcript's.
- **A tool call is logged as its call and its result, never as `part.appended`**, and a `page-ref` belongs to the user
  message that claimed it. Both are skipped explicitly in `logFinishedParts`; a new part type that is not a paragraph
  needs adding there.
- **Never log the same part twice.** `state.logged` is the cursor, and it is seeded to the parts a continued answer
  already had, so a resumed run cannot re-append the paragraph it inherited.
- **A step's usage is that step's own.** The running total is `state.usage`, which is what `turn.finished` reports;
  `step.finished` gets `stepUsage`. Reversing those two makes a chat's token figures nonsense in a way that only shows
  up in an export.
- **The caller owns the clock, the throttle and the log.** `hooks.commit(immediate)` is throttled by `chat.ts` (text
  deltas), `hooks.firstToken(at)` starts the run clock, and `hooks.log` appends to the chat. The reducer must not grow a
  `setTimeout` — that is the thing that would make it impossible to run from anywhere but a document.
- **An unknown event is ignored**, not an error: the AI SDK adds events, and a new one must be able to arrive without
  breaking a run.
- **The provider's total replaces the step sum; a continued answer adds to what it had.** Both live in
  `mergeTotalUsage`, along with the third rule that is easy to lose: `outputTokens` stays about _this run_, because that
  is what the panel's tokens-per-second describes.
- **A switched-off bound contributes no condition at all**, not an always-false one (`createRunLimits`). An empty
  `stopConditions` is what makes `streamText` run until the model stops asking for tools, which is the state Settings
  warns about.
- **The offer names the bound that fired, and only when the run wrote something.** `offer()` returns `null` for a run
  that added nothing, so a continuation that achieved nothing cannot re-offer the same banner for ever.
- A change here is covered by `stream.test.ts` / `limits.test.ts` **and** `npm run e2e`: the logic can be right and the
  loop can wire it wrongly, which is what the browser suite is for (`34`, `38`, `71`).
