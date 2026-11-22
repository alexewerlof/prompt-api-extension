# Prefix caching and why the append-only rule exists

## What actually happens on a local server

llama.cpp, Ollama, LM Studio and vLLM all keep the KV cache of the last request and reuse
the part of the new prompt that is an exact prefix of it. A cache hit means those tokens are
not reprocessed at all; a cache miss means the whole prefix is recomputed before the first
token can be sampled. On a 12B model that difference is the gap between "instant" and
"twenty seconds of nothing".

Three details matter more than the marketing:

- **It is prefix-exact.** One changed token near the front invalidates everything after it.
  Changing the system prompt, reordering sections, adding a contributor in the middle, or
  editing a page block all behave the same way.
- **It is shared, and concurrency is how it is spent.** A server does not give each client its
  own cache. See "One cache, several conversations" below: a second chat either shrinks what
  the first can hold or competes with it for the same memory, so "reload the panel and ask
  again" is not free while something else is running.
- **Frontier providers do the same thing differently.** Hosted APIs cache on a prefix of a
  few hundred tokens or more and charge less when it hits. The invariant is identical, so a
  change justified by "the hosted provider handles it" is still a regression locally.

## One cache, several conversations

One KV cache serves every request the server is running. That is the one prompt cost no diff
can show, and it is why the same turn is fast alone and slow beside another chat. It is also
the area where local runtimes differ most, and where they keep changing, so learn the shapes
and then ask the server which one it is running.

- **Split.** One context divided by the parallelism setting: N sequences get `ctx / N` each.
  The server will not politely refuse a prompt that no longer fits — it truncates, or the
  request fails — so the window on the model card stops being true, and a higher parallelism
  value buys concurrency by making every conversation smaller.
- **Shared pool.** One buffer that all sequences allocate from, with the parallelism setting
  only capping how many run at once. Nothing is partitioned, so one long request can eat the
  pool; when it fills, the server frees space by dropping idle sequences, and if that is not
  enough it may abort one that is still working. A second chat can therefore hurt the first in
  the middle of its answer, not just at its start.
- **Offload.** Evicted prefixes parked in host RAM or on disk and restored for the next request
  that matches. This turns a full reprocess into a partial one plus a copy — cheaper, not free
  — and it usually dies with the process or the model instance unless persistence is
  configured. Selection is by recency or by prefix similarity depending on the implementation;
  either way it is a bet about which conversation comes back.
- **Multiply.** Some runtimes grow the allocation with the parallelism setting instead of
  dividing it, so the symptom is memory pressure or eviction rather than truncation. There the
  question is whether the machine can hold the extra cache at all.

Two consequences survive every version of the above:

- **Aggregate throughput is not per-answer latency.** Continuous batching interleaves sequences
  in one decode loop. Four chats at once finish sooner *as a group*, and each one is slower than
  it would be alone. "Run two chats concurrently" is never "each of them is as fast as before".
- **A miss is charged to whoever is waiting.** Any extra call to the same model — a second
  conversation, a concurrent side question, a parallel tool loop — competes for the cache the
  visible answer is using. The prompt queue is not only politeness: it is what keeps one
  conversation's prefix from being evicted by the next one.

When a turn is slow and the diff does not explain it, check in this order before touching the
prompt: how many chats or clients the server has; what parallelism it was started with; whether
any cache sizing or offload option is set; and whether the model was reloaded, which drops every
cached prefix. Do not conclude "the prompt got bigger" from a slow answer alone, and do not
conclude "caching is broken" either — read the server's own numbers (cache-read tokens on the
usage object, or the prompt and timing fields on the completion response) before changing
anything.

### A snapshot, not a specification

What follows was true of the three common local runtimes in November 2026. It is here so a
familiar symptom is recognizable, **not** so it can be restated without checking: this area
changed several times inside a single year, and a default is the first thing to move.

- `llama-server` divided the context by the parallelism setting, then added a unified buffer
  shared by every slot (with parallelism only capping concurrency) and made that the default,
  then added host-RAM prompt caching with similarity-based selection and a manual per-slot save
  to disk. A current build's flags, `/props` or startup log is the only way to know which
  applies.
- LM Studio's MLX engine — not `mlx-lm` — added a disk-backed prefix cache: KV state
  checkpointed at fixed token boundaries into one temporary file, evicted by LRU, restored for
  the longest surviving prefix, cleared when the model unloads. That is why it buys back a
  prefix within a session but not across a restart.
- Ollama's parallel setting grew the context allocation instead of dividing it, so there the
  cost of concurrency is memory rather than a smaller window.

Read long after that date? Assume the four shapes above and re-derive the flags and defaults
from the server in front of you.

## What the harness does to stay inside the prefix

The assembled context has a fixed order: the system prompt, the environment note, the open-tab
line, the skills catalogue, the MCP note, the summary, the archived page blocks, then history and
the new turn.
Page blocks belonging to the live history ride on the user turns that introduced them, not
on the system prompt. Each contributor renders once and is stored:

- A page block is produced at capture and saved with its page. Its timestamp goes to the
  second precisely so that two snapshots of one document are distinguishable — not so that
  it can be refreshed later.
- `toModelMessages` prefixes a user turn with the blocks that turn introduced, at most once
  per page. It replays tool calls and results. It drops calls that never got a result,
  because a dangling tool call is rejected by some providers and fabricated by others.
- The queue, the transcript and the conversation are append-only. Regenerating an answer
  replaces the last assistant message, which is the tail — that is allowed. Editing an
  earlier turn is not.

## The compaction boundary

Compaction is the only rewrite, so it is worth being precise about what it costs.

1. **Pre-flight, not mid-stream.** The decision uses a token estimate against a threshold of
   the calibrated window. If the next request would overflow, the run compacts first, then
   sends. Streaming is never interrupted to squeeze tokens.
2. **Cheap pass first.** Finished reasoning traces are dropped and old tool output is
   truncated to a few hundred characters with a marker. This costs no model call and is
   usually enough on a chat that read a lot of pages early.
3. **Summary only if needed.** The oldest turns, keeping the most recent few turns raw, are
   summarized in one call. The new summary merges the previous one, so there is one
   cumulative summary rather than a stack of them; a chain of summaries would be both more
   expensive and less coherent.
4. **Blocks survive.** A summarized turn's page block moves into the system prompt, because
   a summary cannot carry an outline, and a handle the model can still read is worth more
   than a sentence about the page.

The cache miss after a compaction is expected and accepted: it happens once, at a moment
when the alternative is a hard context overflow. What is not acceptable is a "small"
rewrite in the middle of a conversation for cosmetic reasons.

## Reasoning about a specific edit

Ask in order:

1. Does this change any bytes the previous request already contained?
2. If yes, is the change worth a full reprocess of the prefix on the next turn?
3. If yes again, is there a version of the change that only affects what comes after the
   existing content — a new block, an appended tool result, a new system line at the end of
   the system section?

The third question solves most cases. Adding a rule to the system prompt is a prefix change
by nature, so it is a decision, not an incidental edit: it will be paid for once, and then be
free forever — unless the rule is conditional, in which case it changes shape from turn to
turn and is never free.

## Measuring

The strongest signal is already collected: providers report cache-read tokens alongside input
tokens, and the harness accumulates them per answer. A turn whose cache-read count is close
to its input count was almost entirely a prefix hit; a turn with a high input count and a near
zero cache read reprocessed everything. When a slow answer needs explaining, look there
before looking at the machine — a local server with a stable prefix will show a doubling of
speed with no code change at all.

- A request body is recorded by the browser test harness, so "did the prefix move" is a
  string comparison, not an opinion. Snapshot the body, make the change, diff.
- Provider-reported usage is exact and post-hoc. Pre-flight estimates are deliberately crude;
  do not calibrate a threshold against them when a real number exists.
- Watch the time-to-first-token in the per-answer stats. A regression there after a prompt
  change is almost always a cache miss, not a slower machine. Tokens per second tells you
  whether a slow answer was prefill or generation; the two have completely different fixes.
- Remember that a cache hit is a server-side courtesy, not a guarantee. A provider without
  prompt caching makes every rule in this file still correct and every penalty twice as
  expensive, so it is worth knowing which one the user is on before optimizing.
