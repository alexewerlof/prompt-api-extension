# Loop guards

A local model loops in five regular ways (see "Loops, and what ends them" in `SKILL.md`). Every
guard here is deterministic, per-run and free: a hash, a repeated substring, a 3-gram overlap, a
counter. None of them calls a model, none of them writes to a store, and none of them turns a
trip into a failed turn.

## The four hook points

| Hook | Where | What it may change |
| --- | --- | --- |
| Request transform | `transformParams` in `src/state/loop-guard.ts`, on every step | Which tools are offered, the system note, `temperature`/`frequency_penalty`, and a pruned prompt |
| Stream reader | `wrapStream` in the same file, per delta | Cut this step, then re-ask once at the run level |
| Tool execute | `guardTools` around each `execute` | Refuse a duplicate, prefix one directive line, or normalize an error |
| Run end | `src/state/chat.ts` after the stream | Re-ask a trivial stop, or spend one tool-free synthesis step |

The request transform is the only place that can change what the provider receives, so it owns
forced synthesis, dynamic tool filtering and prompt pruning. The stream reader is the only place
that can see a repetition while it is happening, so it owns the stutter and `<think>` checks — and
it may only *end the step*; the retry is a new step, decided at the run level.

## Constants

| Constant | Value | Why that number |
| --- | --- | --- |
| `PROMPT_CHAR_CEILING` | 24,000 (~6k tokens) | Effective attention, not the advertised window |
| `TOOL_RESULT_MAX_CHARS` | 2,500 | Head + tail, so a conclusion is never the part that was cut |
| `STUTTER_MIN_CHARS` | 24 | Long enough that a legitimate repeated phrase does not trip it |
| `STUTTER_MIN_REPEATS` | 3 | Two is a rhetorical device; three is a stuck sampler |
| `THINK_MAX_CHARS` | 6,000 (~1,500 tokens) | Past this the trace costs more than the answer is worth |
| `STAGNATION_LIMIT` | 4 | Four read-only steps is exploration; five is paralysis |
| `DUPLICATE_ATTEMPTS` | 2 | The second identical call is answered from cache, the third withdraws the tool |
| `CYCLE_WINDOW` | 6 | `A -> B -> A` fits three; six allows two interleaved attempts |
| `NEAR_DUPLICATE_RATIO` | 0.90 | Word 3-gram Jaccard; paraphrases sit above, new facts below |
| `NEAR_DUPLICATE_STREAK` | 3 | The same content three times is a loop, twice is a comparison |
| `EMPTY_RESULT_STREAK` | 2 | One miss is a wrong query; two is a wrong plan |
| `MAX_STOP_REJECTIONS` | 2 | Enough to recover a leaked tool call, not enough to argue |
| `MIN_ANSWER_CHARS` | 12 | A greeting passes; an empty bubble does not |

## Order of checks in the tool path

1. **Duplicate.** `fnv1a(tool + stableStringify(input))` already ran with a result? Return that
   result prefixed with `[DUPLICATE_BLOCKED: …]` and do not execute. A third identical call also
   withdraws the tool from the next request.
2. **Execute.**
3. **Cycle.** Hash the result. If `(tool, target, hash)` equals the entry two places back in the
   six-entry window, prefix `[CYCLE_DETECTED: …]` and make the next request tool-free.
4. **Near-duplicate.** Word 3-gram Jaccard above 0.90 against the previous two results for the
   same target: prefix `[NO_OP: …]`, and at three in a row make the next request tool-free.
5. **Stagnation.** A read-only call increments `readSteps`; `remember` resets it. At four, the
   discovery tools (`shell`, `search_web`, `read_page`, `get_selection`) are withheld.
6. **Empty or failing.** Two empty results or two failures in a row prefix
   `[EMPTY_RESULT: …]` / `[TOOL_ERROR: …]` with the next action to take.

`remember` is the only mutating tool, so step 3 and 4 compare *results*; see the note in
`SKILL.md` about why that is the read-only agent's version of "nothing changed".

## What the model is told

- `[DUPLICATE_BLOCKED: identical call already executed on step N. Choose a different action or
  answer the user.]`
- `[CYCLE_DETECTED: your last call returned a result you already had. Answer from what you have.]`
- `[NO_OP: this result is nearly identical to the last ones for the same target. Make a different
  call or answer the user.]`
- `[EMPTY_RESULT: two calls in a row found nothing. List what is available first, then broaden the
  query.]`
- `[TOOL_ERROR: two calls in a row failed. Check the arguments against the example, or choose a
  different tool.]`
- Forced synthesis note: "You have reached the tool budget. Answer now from what you have already
  read. Do not ask for more tools."
- The pruned history carries one `[SESSION_STATE]` line — goal, targets already inspected, writes
  made — so the model can still say what it has done after its old tool output was stubbed.

Free-form stack traces never reach the model: a thrown tool error becomes two lines (the invalid
field, then one valid JSON example for that tool).

## What a guard must not cost

- **The prefix cache.** A request transform that rewrites the prompt is a cache miss for every
  token after the change. Tools are filtered and the note is added only on a trip; pruning happens
  only when the prompt is already over the ceiling; nothing stable is recomputed per step.
- **A second model call.** No summarizer, no classifier, no embedding. A loop detector that needs
  a model is a loop detector that shares the cache with the answer.
- **Durability.** Nothing is stored. The state dies with the run, so a reopened chat starts clean.

## Honest limits

- A cut stream ends that step without the provider's usage. The synthesized `finish` carries no
  token counts, so the meter reports the step as an estimate rather than a fact.
- A client-side reasoning budget cannot stop the server from generating; it stops us from paying
  attention to it, and the retry asks for the answer explicitly.
- The reasoning check sees reasoning deltas and literal `<think>` tags. A server that folds a
  trace into ordinary content without tags is only caught by the stutter check or the time bound.
- MCP tools have no known target, so their target is the stable JSON of their arguments; a cycle
  across two servers is still caught, a cycle inside one server's opaque state is not.
- Classifying "empty" is per tool (`shell` status, `ok: false`, an empty string). A tool that
  reports success with a useless result is caught by the cycle check, not this one.

## Verify

- `npm test -- loop-guard` runs the unit tests: hash stability, the stutter window, the reasoning
  budget, every tool decision, pruning, and the stop directive.
- `npm run e2e -- <n>` for the scenario that drives a stutter or a duplicate through the fake
  server; the suite records every request body, so a guard that did not fire is visible as a
  request that still carries the withdrawn tool.
