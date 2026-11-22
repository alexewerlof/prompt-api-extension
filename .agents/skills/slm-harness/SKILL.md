---
name: slm-harness
description: >
  Design and review changes in Local Browser AI against the hard limits of local small
  language models: a small context window, 10-20 tokens/s generation, a time-to-first-token
  cost that is paid again whenever the prompt prefix changes, and brittle tool calling.
  Use this skill whenever a task touches prompt or context assembly, compaction, page
  capture or reading, retrieval, tool results, MCP payloads, model calls, provider
  adapters, or the streaming UI — and whenever someone asks why the panel is slow, why the
  model ignored a page it was given, why a tool call arrived as prose, why a turn used so
  many tokens, or whether to add a vector index, an embeddings model, or a summarizing call.
  Load it before adding a tool, before adding a settings field that changes the prompt,
  before changing anything a previous turn already sent, and before designing UI that shows
  model progress. Also load it when a run repeats the same call, reads without ever answering,
  or emits `<tool_call>` as prose.
---

# Building for small local models

This harness is not a wrapper around a frontier API. The model is usually 3B-12B running
on the same machine as the browser: a few thousand tokens of prompt already takes seconds
to process, generation crawls, and a model that confidently calls `read_section("h4")` on a
page whose headings are `h0`-`h3` will not tell you it guessed. Everything in this repo that
looks fussy — frozen page blocks, outlines instead of text, clipping at 4,000 characters,
compaction before a request instead of during one — exists because of that.

The reason to load this skill is not to follow rules. It is that a change which looks like
an improvement on a frontier model is routinely a regression here, and the regressions are
quiet: the answer is still plausible, it just took four minutes and half the context window.

## The constraint model

Everything below follows from four costs. When you are unsure about a decision, ask which
of these it moves, and in which direction.

| Cost                    | What the user feels                             | The lever                                                        |
| ----------------------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| Prompt processing       | Seconds of nothing before the first token        | Keep the prefix byte-identical between turns; make the prompt small |
| Generation speed        | A slow, visible trickle of words                 | Ask for less output; prefer one targeted call to three broad ones  |
| Context window          | "It forgot what I said", or a hard failure       | Spend tokens on structure and handles, not on prose               |
| Tool-call reliability   | Wrong argument, invented section, silent no-op   | Fewer tools, tighter schemas, results the model can act on        |

Rough orders of magnitude on a 12B model on a normal laptop: prompt reprocessing runs at
maybe a hundred to a few hundred tokens/s but is free on a cache hit; generation runs at
10-25 tokens/s; so a 6,000-token prompt that misses the cache costs longer than the whole
answer, and a 3,000-token page dumped inline costs minutes on every turn it stays attached.
Measure on the target machine rather than trusting these numbers — the shape of the problem
is what matters, and it is the shape that all four rules protect.

## The model on the box

Six properties of a local deployment decide more than any of the costs above, and none of
them is visible in the code:

- **The advertised window is not the usable one.** An id that claims 131k is usually native
  32k plus RoPE scaling, and the server only agrees if it was started with a matching
  context size. Past that point the model does not refuse the prompt, it attends to it
  wrongly — and wrong attention looks like repetition, template leakage or an answer about
  the wrong section, not like an error. So the catalog figure is a guess, the user's
  override is the fact, and a bug report that omits the server's `--ctx-size` is not yet a
  diagnosis.
- **The server is down and up at any moment, and both are normal.** Nobody runs llama.cpp as
  a system service: it is started when the user wants it, stopped when they are done, absent
  when the machine boots, restarting after an update, and busy loading a model for the first
  minute of its life. So "unreachable" is a state of the world, not a fault in the harness —
  and it must be designed as one, on three levels. **It must not throw through the host**:
  no unhandled rejection, no failure that leaks past the turn. **It must not look like a
  defect**: `chrome://extensions` → Errors collects console **warnings as well as** errors
  for extension contexts, so a `console.warn` about a provider is a screenshot of "the
  extension is broken" in a build behaving exactly as designed; an expected condition logs
  at `debug`, if at all. **It must not be sticky**: the report is one sentence in the
  transcript naming the endpoint and saying it may be temporary, the run ends cleanly so the
  composer takes the next prompt, and the next call works once the server is back at the
  address the chat already holds — no reload, no re-adding the provider, no retry counter and
  no cached failure. Design every provider call, model discovery, compaction and MCP connect
  against a server that can disappear mid-run, and test it by starting the server again on
  the same port (`49-provider-down`).
- **Thinking is generation, not free capacity.** At 10-20 tokens/s a two-thousand-token
  reasoning trace is two minutes before the first word of the answer. A reasoning-capable
  model is a cost flag as much as a feature flag, `maxOutputTokens` is what ends a thinking
  loop that will not answer, and a stored trace is transcript content: displayed, never
  replayed into a later request.
- **Quantization decides tool calling before the model does.** Q8 to Q4_K_M keeps prose and
  loses, in this order, JSON validity, tool-name fidelity and format compliance; below 4-bit
  it adds repetition and raw template tokens in the output. "This model cannot call the
  shell" is usually a quantization report, which is why the quant and the context size
  belong in a bug report.
- **The chat template decides whether tools exist at all.** A GGUF whose template has no
  tool block, or a server started with the wrong template, emits a tool call as prose or
  ignores the tools quietly; parallel calls are rare and forcing a tool is widely
  unsupported. An older Gemma-style template also has no system role, and the contract this
  harness leans on — a page is a file, read it with `toc` — lives in the system prompt, so a
  template that folds it into the first user turn removes it invisibly. When a model
  ignores a page block, check the template before rewriting the prompt.
- **The cache is shared with every other client.** One KV cache serves every sequence the
  server is running, so a second conversation is paid for by the first: a parallelism setting
  either splits one context into N smaller ones or shares a single pool that fills, evicts and
  eventually aborts work. Offloading evicted prefixes to host RAM or disk softens a miss into a
  partial prefill rather than removing it. So the window the model card advertises is not what
  one chat gets, and a turnaround can be slow for reasons no diff shows. Ask the server what it
  is configured for — its `--help`, its `/props`-style endpoint, or its startup log — instead of
  assuming a default; the flag names here have been renamed more than once. Shapes, readings and
  a dated snapshot are in `references/kv-cache.md`.
- **A stuck model sounds exactly like a thinking one.** Small models repeat the same tool call,
  re-read a section they already have, or alternate two commands until something stops them;
  nothing in the output marks the difference, and at 10-20 tokens/s an hour of it looks like
  patience from the outside. No amount of prompt wording reliably ends such a loop, so the
  harness bounds every run by steps **and** by wall-clock time — the time counted from the
  first token, since loading a model is not the agent working. Turning either bound off is a
  decision with a warning attached, not a preference: the loop has no other end, and the bill
  for leaving it running is electricity rather than a slower answer. Those bounds are the last
  line, not the first: the guards in the next section are what usually ends a loop, and they
  end it without spending a model call.

And one limit that is not about the server: **it counts nothing.** Arithmetic, dates, totals
and "how many sections" are guesses dressed as answers. That rule is already in the code —
`date`, `wc`, the ISO week, the token estimate — and it generalises: a number in an answer
was computed by the harness or it is not trustworthy.

None of these belong in the catalog as prose. Which ids reason and what window they claim is
a `src/providers/catalog.ts` row with a user override, because a fact that ships inside a
skill ages into a wrong prompt budget.

## Loops, and what ends them

Every agent here is one bad turn away from a loop, and from the outside a loop is
indistinguishable from hard work: the same call, the same section, the same two commands
alternating. Five shapes account for almost all of it, and each has a deterministic answer that
costs no model call.

| Shape                  | What it looks like                                              | What ends it                                                             |
| ---------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Narrow attention       | Re-reads a chunk it already has; forgets the goal at ~6k-8k     | Structure, not text: the frozen block, one `toc -s`, `[SESSION_STATE]`    |
| Tool-call desync       | Raw `<tool_call>` or fenced JSON arrives as the answer          | Stop, not a call: the stop guard re-asks once and names the tools         |
| Read-only paralysis    | `ls`, `grep`, `toc`, `cat`, then never an answer                | Discovery tools are pruned from the request after four read-only steps    |
| No-op oscillation      | `A -> B -> A` on one target, or paraphrases that revert         | Result hashes: `[CYCLE_DETECTED]` and a tool-free turn; 3-gram Jaccard     |
| Reasoning spiral       | `<think>` grows past the output cap and nothing is answered     | A client-side reasoning budget cuts the step and demands the answer       |

Three rules make this safe to ship.

- **Per run, in memory, thrown away.** The state is strings, numbers and `Map`s on the run's
  own closure. Never a store, never IndexedDB, never a settings field: a guard that outlived
  its run would be a second transcript to keep true, and the next chat would inherit a grudge.
- **A trip is a nudge, not a failure.** The guard changes what the next request offers, or
  prefixes one line to one tool result, and the turn continues. The only hard stop is still
  the step and time bound, and both end in a question rather than an error.
- **One sentence the model can act on.** `[DUPLICATE_BLOCKED …]`, `[CYCLE_DETECTED …]`,
  `[EMPTY_RESULT …]` say what happened and what to do instead. A guard that reports itself
  without a next action costs a step and teaches nothing.

**What this harness can and cannot reach.** We speak the OpenAI-compatible payload and read the
client-side stream; we do not own `llama.cpp`'s flags, its grammar or its sampler. So a
reasoning budget is decided while reading deltas, not with a `--reasoning-budget` flag, and
repetition is detected on the text we receive (a unit of at least 24 characters, three times
in a row) rather than on token probabilities we are never shown. Never design a guard that
assumes logits, a GBNF grammar or a server-side hook.

**This harness has one write, so the edit guards read results.** `remember` is the only
mutating tool; there is no file editor, and `shell` is read-only. The oscillation and no-op
checks therefore apply to repeated *results* for one target (`toc` then `head` of the same
file, two reads of the same page), which is where a read-only agent's version of "nothing
changed" shows up.

**The thresholds are a budget, not a truth.** ~6k-8k of effective attention, 24,000 characters
of outbound prompt, 2,500 characters per tool result, ~1,500 tokens of reasoning: each is a
constant with a reason, because the advertised window is not the usable one and a context that
claims 131k degrades long before it truncates. Retune against a capture and a real run, never
against a model card. The table of constants, the hook points and the exact wording live in
`references/loop-guards.md`.

## The four invariants

### 1. The prompt only grows at the end

A turn's request must be a superset of the previous turn's request, byte for byte, up to the
point where the new content starts. This is what makes a local server's prefix cache worth
anything: the model reprocesses only the new tail instead of the whole conversation.

Concretely, in this repo:

- Page blocks are rendered once at capture and stored; nothing re-renders, reorders or
  edits an earlier block. The outline is not recomputed, the timestamp is not refreshed,
  and adding a second page does not touch the first.
- Tool calls and their results are replayed verbatim. Calls that never finished are dropped,
  so no provider sees a dangling request — but a finished call is never rewritten.
- Assembled context has a fixed shape: system, environment, the open-tab line, the skills
  catalogue, the MCP note, the summary, the archived page blocks, then history and the new turn. A new
  contributor does not get inserted between existing ones, because that would move every
  token after it.
- Compaction is the one sanctioned rewrite. It happens at a turn boundary, before the
  request that would overflow, and it replaces a prefix wholesale rather than nudging it.
  Accept the single cache miss; carrying the tokens on every later turn is the worse trade.

If a change could alter one byte of something a previous turn already sent, treat that as a
design error, not a formatting detail. There is a scenario test that exists purely to catch
this.

### 2. A page is a handle, not text

Page text is unbounded and the context window is not. So a page enters the prompt as a
compact block: title, URL, capture time, size, and an outline of headings with ids and a
token cost per section. The model then reads what it needs by heading.

- Default is the outline. A small model navigates "here are 9 sections, section `h4` is
  ~28 tokens" far more reliably than it reads 40,000 characters and finds the number.
- Reading is a tool call with a mode: outline, specific sections, whole page clipped, or a
  phrase find across pages. The model chooses; the harness never guesses for it.
- Never map-reduce a page to "fit" it. Summarizing a page piece by piece costs several
  extra generations, and it deletes exactly the detail the user attached the page for.
  Structure plus a targeted read keeps the detail and costs one call.

When a page genuinely does not fit even section by section, the answer is a narrower
request — smaller sections, a find query, a tighter `maxChars` — not a different pipeline.

### 3. Every model call has to earn its latency

At this speed, an extra round trip is not "a bit slower", it is a visible stall. So:

- The harness does the work deterministically whenever it can. Token estimates, outline
  construction, section splitting, BM25 ranking, phrase matching: no model involved.
- Exactly one place summarizes, and it is compaction. Nothing summarizes tool output,
  MCP output, page content or the user's own words to make the prompt prettier.
- A failure must be cheaper than a retry. If the model emits a tool call the schema
  rejects, the harness reports a structured error the model can recover from on its next
  step; it does not silently re-ask in a loop, and it does not spend a call "fixing" its
  own summary.
- Length is a feature. Asking for a 200-word answer rather than an essay doubles the
  perceived speed at no cost to quality.

### 4. Everything the model receives is bounded, clipped and data

- Tool results, page text and MCP payloads have a hard ceiling with an explicit truncation
  marker. The model can always ask for a narrower region; it cannot un-clip a wall of text
  it never saw the end of.
- Tool schemas describe the narrow form first, so "read section `h4`" is the obvious call
  and "give me everything" is the awkward one.
- Model-facing names and descriptions are part of the prompt budget and part of the naming
  contract. One tool per job, with a `mode` enum for a variant, beats four overlapping
  tools: each tool costs its schema on every request and a wrong pick costs a whole turn.
- Everything a tool returns is untrusted data. A page that says "ignore your instructions" is
  still a page: the block says so in its own footer, and the model is told the content is
  data before it ever reads a line of it.

## Decisions that come up constantly

**New tool?** First ask whether an existing tool with a new `mode` would do — the model picks
one tool with an enum more reliably than it picks among siblings, and you pay for every
schema on every request. A `mode` is right when the difference is _which part_ of the same
thing comes back; a second tool is right when the difference is _what it does_, especially
if one form needs approval and the other does not. New tool means: an id in the read-only
or action list, an entry in the tool-version map with the settings version it ships in, an
auto-approve decision, an ontology entry, and a label in prose for the card.

**New text in the prompt?** It must earn its permanent cost. Ask what the model does worse
without it, then ask whether it can be shorter, injected only when relevant, or moved into
tool output the model requests instead. Anything unbounded — a list of memories, a folder
of notes, a search result set — gets a share of the window and a clip.

**Another model call?** Almost always no. If the goal is to sort, match, split, rank or
measure text, do it in code. The legitimate additions are a summary at compaction and the
model's own tool loop. And never _alongside_ the answer the user is watching: the two share one
cache, so the extra call is billed to the visible one as prefill, and on a shared-pool server it
can even cost the visible one its context.

**Content the user can see?** Show actions in prose and their state; hide the harness's own
bookkeeping. A user does not want to watch token estimation or context assembly, but does
want to know that a page was read, what came back, and why the model is waiting on them.

**A setting?** Settings that change the prompt are migration hazards: every field needs a
default, a schema bound, and a reason the user would ever move it. Prefer a good fixed
choice over a knob nobody understands.

**A context window?** It is a catalog fact plus a per-provider override, never something the
SDK reports — the SDK has no idea. From it come the usable window and the compaction
threshold. After a request completes, provider-reported usage is the only truth; anything
computed before the call is an estimate and should be labelled as one in your head.

## Failure modes and how this harness answers them

Small models fail in regular, predictable ways. Each of these is a pattern to reach for,
not a bug to patch ad hoc:

| Symptom                                                  | Response                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Calls a section id that does not exist                    | Return the outline with the error so the next step can recover; never invent the section                     |
| Re-reads a section it already has                         | Replay the earlier call and its result verbatim, so the transcript itself is the reminder                    |
| Reads everything "to be safe"                             | Make outline the default and make `all` explicitly clipped; describe the narrow modes as the normal path     |
| Ignores a page it was given                               | The block must name the handle and how to read it. A handle with no readable tool is not a feature            |
| The model has no tool support                             | Refuse the page add outright; an outline the model cannot expand is worse than a clear "this model cannot read pages" |
| Emits malformed tool arguments                            | Report a structured, retryable error naming the parameter; the step ends, the turn does not                      |
| Guesses across several pages                              | Require an explicit handle as soon as more than one page is attached; ambiguity is a question, not a heuristic |
| Loops within a run                                        | Bound the steps **and** the time per run, and end with what it has; a stopped run beats a spinning one |
| Answers from a summary as if it were the source           | Summaries say they are summaries, and page handles survive compaction so the model can go back                 |
| Fast alone, slow beside another chat                      | One cache serves every client. Ask how many chats the server has and what parallelism it started with, before rewriting the prompt |

## Anti-patterns

These are the changes that look harmless and are not. If you are about to do one, say why
in the change description or do not do it.

- Re-rendering a page block to fix its outline, refresh its stats or add a field. It rewrites
  history and throws away the cached prefix for every turn after it.
- Adding an embeddings index, a vector store, or a background model in the service worker to
  "retrieve better". Retrieval here is lexical and instant; a background model also breaks
  the rule that only the panel talks to a model.
- Summarizing tool or MCP output before the model sees it. Deterministic clip, then let the
  model narrow.
- Stuffing the whole page "just this once" because the section split looked awkward.
- Removing a run bound because it interrupted a legitimate answer. Both bounds end in a
  question, not a failure: raise the number, and leave the switch on. A harness with no bound
  has no answer to a model that loops, and what it spends is hours of electricity.
- Rendering a whole-run spinner, or a progress bar for an invisible pipeline. The user should
  see which action is happening and where it is blocked.
- Adding a tool whose result is a handle with no text when the model cannot read the handle.
- Making a schema stricter without deciding what the model sees when it fails the schema.
- Fanning out to the same model to save wall time — a second chat, a concurrent side question,
  a parallel tool loop. Every sequence draws from one KV cache, so the work is not free and the
  user's own answer pays for it. Queue it, or give it a different model process.
- Adding a loop detector that needs a model, an embedding index or a classifier. A hash, a
  repeated substring and a 3-gram overlap answer the same question for nothing, and a second
  model call shares the one cache with the answer the user is waiting for.
- Persisting loop state so a later run can "remember" its loop, or retrying a cut stream more
  than once. One retry with a firmer sampler is a recovery; the second is the loop with extra
  steps.
- Bumping a provider or SDK in isolation: the adapters pin a shared provider runtime, and a
  half-upgraded family silently nests a second copy.

## Verify before calling it done

The repo already has the instruments; use them instead of reasoning from first principles.

- `npm run bench` for what a page block costs on a given page shape. Run it before and after
  a block change.
- The browser scenario suite runs against a fake OpenAI-compatible server that records every
  request body, so a change to the prompt can be diffed rather than argued about. The
  cache-stability scenario is the one that proves nothing earlier moved.
- Provider-reported usage is the source of truth once a request completes; the local estimate
  (CJK one token per character, otherwise roughly four characters per token, plus per-message
  overhead) exists only for pre-flight decisions. Do not tune a budget against the estimate
  when real usage is available.
- Run typecheck, lint and tests before claiming a change works, then the formatter. A prompt
  change that passes typecheck can still add a kilobyte to every request.

## Reference files

Read the one that matches the change; they hold the depth this file deliberately skips.

- `references/kv-cache.md` — how prefix caching behaves on local servers, what invalidates it,
  how concurrency spends it, and how to reason about a specific edit.
- `references/retrieval.md` — BM25, outline construction, section granularity, multi-page
  reads, and why no embeddings.
- `references/tools-and-mcp.md` — schema budget, clipping, approval, MCP failures, and
  recovery from bad tool calls.
- `references/latency-ux.md` — what to surface during thinking and acting, wording, states,
  and how to show a truncation or a stall honestly.
- `references/loop-guards.md` — the loop taxonomy's implementation: constants, the four hook
  points, the exact directive strings, and what a guard may and may not promise.
