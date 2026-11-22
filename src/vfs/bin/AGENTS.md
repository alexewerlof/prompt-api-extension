# `src/vfs/bin` — agent guide

The tree's `/bin`, mirrored: the shell's commands. One file per command, one pure function each, and a sibling
`*.test.ts`. A command is not a tool — the one tool is `shell`, and a command is what its argument names — so nothing
here knows about the model.

## The contract

```ts
export const ls: CommandEntry = {
	usage: 'ls [-l] [path ...]', // the tool description and "command not found" read this
	summary: 'list a directory; -l shows the mode, owner, size and date',
	run: async (argv, ctx) => output(text), // argv[0] is the command's own name
}
```

- **A command is a pure function of `(argv, ctx)`.** `ctx` carries `cwd`, `env`, `fs`, `now` and `maxChars`
  (`../../core/fs/shell/types.ts`). A command never imports `src/state`, never resolves a path itself, and never reads
  settings: the port resolves, the command asks.
- **Paths go to `ctx.fs` unresolved.** `ctx.fs.stat`, `list` and `read` take the path the user typed, so `~` and `..`
  mean one thing in every command.
- **Never format your own POSIX error.** Catch nothing — let the runner turn an `FsError` into
  `cat: cannot open 'x': No such file or directory` with `describeFsError`. A command that wants to keep going after one
  bad path pushes a part instead of throwing.
- **Never refuse in the wrong words.** A bad option is `usageError(command, reason, USAGE)`, which prints the usage
  line; an input that was not given is one sentence naming what to pass (`noInput`/`noStdin` in
  `../../core/fs/shell/input.ts`). A refusal the model can act on costs one step; a generic parse error costs three.
- **Refuse a guess by its own name, before `parseArgs` sees it.** The option parser reports the first letter of a
  cluster, so `-exec` arrives as `invalid option -- 'e'` and a long option as `invalid option -- '-'` — neither names
  the request. `grep` therefore matches `-A`/`-B` with `CONTEXT_ALIAS` and answers "use `-C N`", and `find` matches the
  `-exec`/`-ok` family with `EXEC_PREDICATE` and answers with the pipeline that does the job. Both run on
  `argv.slice(1)` **before** `parseArgs`; a check after it can only ever see one letter.
- **A flag that means what the command already does is accepted, not refused.** `grep -r`, `-R` and `--recursive` read
  as "search this directory", which is what `grep` does without being asked, so `r`/`R` are switches nothing reads and
  the long spelling is dropped before parsing (`withoutRecursiveFlags`). Measured on a small model, refusing `-r` as an
  unknown option cost three of four steps — "invalid option" reads as "this shell cannot search a directory" — and the
  model gave up rather than dropping the flag. The line is: a flag that asks for the default is tolerated; a flag that
  asks for a different behaviour is refused **by name**, with the command that has it.
- **Return `CommandOutput`, not a string.** `output(text)`, `failure(text)` (status 1) and `misuse(text)` (status 2) are
  the three shapes in `../../core/fs/shell/output.ts`; `streamed(text, { stdout, notes, status })` is the fourth, for a
  command whose data and whose diagnostics are not the same text.
- **Register the command in `registry.ts`.** `COMMANDS` there is the only list, sorted by name: the tool description
  (`SHELL_TOOL_DESCRIPTION`), `help`, the "command not found" line and the terminal all read it, so a command cannot
  ship without being discoverable and the description cannot advertise one that does not exist. `describe.test.ts` fails
  if the two disagree.
- **A new command is discovered, not announced.** Nothing outside `registry.ts` lists commands, and the description is
  generated; there is no second place to update. If a list of names appears anywhere else, it is a bug — and `/bin` is
  not a second place either: `executables.ts` renders one file per registry entry, so a command cannot be installed
  without a file and a file cannot name a command that is gone.
- **`describe.ts` is pure and takes the registry as an argument.** It must not import it: `help` needs the same wording,
  and a module that both read the registry and was read by it would be a cycle. `registry.ts` owns the list,
  `describe.ts` owns the words.

## Pipes and stdin

`find . -name '*.md' | grep pricing | head -n 5` is one pipeline: stages joined by `|`, each handed the previous stage's
output as `ctx.stdin` (`;` and `&&` join pipelines, as before). Three rules keep the model's result honest:

1. **`text` is what a reader sees, `stdout` is what the next stage receives.** They are the same for most commands and
   deliberately differ for the ones that mix data with diagnostics — `find` prints its unreachable roots but pipes only
   paths, `grep` prints `no matches` but pipes nothing, `cat` prints headers but pipes only contents. Use `streamed` for
   those and plain `output`/`failure` everywhere else, so a single command's output stays byte-identical.
2. **`notes` is never piped.** A middle stage's notes are printed where its output would have been, because its text
   became data and a diagnostic must not be counted by the command on the other side of the `|`.
3. **The status is the last stage's**, except that a status 2 (a usage error: the command never ran) ends the pipeline.
   A status 1 does not, so `grep zzz x | wc -l` prints `0` and exits 0, as GNU does.

**A command with no path reads the pipe.** `readInputs(command, operands, ctx)` in `../../core/fs/shell/input.ts` is the
one rule: operands name files, `-` names the pipe, and no operand at all means the pipe. With neither, a reader refuses
in one sentence (`cat: no input; pass a file name, or put this command after a |`) — POSIX-strict, because
`grep pricing` silently searching the working directory is exactly the confusion the old default caused. `undefined`
stdin is "nothing was piped into me" and `''` is "a pipe delivered nothing"; `readInputs` and every reader must keep
them apart.

Readers are `cat`, `grep`, `head`, `tail`, `wc`, `sort` and `uniq`. `find`, `ls`, `pwd`, `date`, `uname`, `whoami`,
`mount` and `help` never read stdin: they answer a question about the tree, and a pipe into one is a mistake worth
ignoring rather than a second meaning.

**`toc` is the one command that refuses a pipe, and it says why.** Every line it prints is a line number, and the
numbers of a merged stream belong to no file — worse, `head -n 200 f | toc` would _look_ right while `tail -n 200 f`
would not, which is the kind of bug nobody reads twice. The refusal is one sentence
(`toc: name a file; line numbers belong to a file, not to a pipe`), and it is a status 1 so a pipeline keeps going. It
still _writes_ to a pipe: `toc f | grep -i x` narrows the heading list, because the headings are data and nothing about
them is a position.

**A wrong name that means something else elsewhere gets a sentence.** `RENAMED_COMMANDS` in `registry.ts` maps the names
a model reaches for — `md`, `md-chunker` — to `toc`, and `index.ts` answers them with `md is \`toc\` here:
…`instead of`command not found`. They are not aliases and appear nowhere else: not in `COMMANDS`, `help`, `/bin` or the
description.

## The shell it is not

No redirection, no variables, no command substitution, no programs, no network, no `cd`, and no `||`. The parser refuses
each by name (`../../core/fs/shell/parse.ts`), and the tool description says so once. `grep` matches literal text; a
`RegExp` cannot be interrupted, so a pathological pattern would hang the panel.

**`*` and `?` are ordinary characters**, because nothing in this shell expands a glob: they reach the command exactly as
typed, and only `find -name` reads them — through the linear matcher in `../../core/fs/search.ts`, never a `RegExp`. A
character class (`[ab]`) is still refused by name, with the two wildcards to use instead. So a command that takes a path
must _not_ invent glob support; `ls '*.md'` is a file name, not a pattern.

**A path a walk could not read is named, then counted.** `grep: skipped 1 path it could not read` names neither the path
nor the reason, and a model reading it concluded the command could not search at all rather than that one directory was
denied — so `grep` prints the first three failures in the same `grep: cannot open 'path': reason` shape `ls` uses
(`describeFsError`) and counts the rest. `find` can only count them, because `searchTree` reports a total rather than
the paths; give it the paths if that ever matters. Either way the total is stated, because a search that quietly stopped
must never read as complete.

**A recursive walk lives in `../../core/fs/search.ts`, not in a command.** `find` and the file explorer's search box are
one recursion with two matchers: `searchTree` takes `stat`/`list` as a port, bounds the work (`MAX_SEARCH_MATCHES`,
`MAX_SEARCH_PATHS`, `DEFAULT_SEARCH_DEPTH`), reports which bound stopped it, and returns matches and root failures in
the order the walk met them. A second walk would let the command and the page disagree about what is under a directory,
so a new predicate belongs in the command's `matches` callback and a new caller in `src/state/fs/`.

**`mount` is the tree's map, and the only one.** It prints one `mount`-style line per row of `MOUNTS`
(`lbai on /etc type render (ro) — what the directory holds`), so a new mount is a fact the model can find without a doc
file. There is deliberately no `/proc/mounts` and no shipped manual: a command is named in the tool description, and a
path has to be guessed first.

## Testing

`testing.ts` is an in-memory `ShellFs` and `testing-context.ts` builds a `ShellContext`; both are test-only and nothing
in the app imports them. Use them rather than the stores:

```ts
const ctx = testContext({ '/home/user/Documents/a.md': 'hello\n' })
expect(await cat.run(['cat', 'Documents/a.md'], ctx)).toEqual({ text: 'hello\n', status: 0 })
```

A command with a **multi-letter option** passes it as one word: `find.run(['find', '.', '-name', '*.md'], ctx)`. The
shared `parseArgs` (`../../core/fs/shell/args.ts`) treats a `values` entry longer than one character as a whole-token
option (`-name x`, `-name=x`), so `-name` is never read as `-n ame`; `-l`, `-ln` and `-n 5` behave as they always did.

Test what a model would read: the exact output shape (GNU's columns, headers, blank lines), the refusal sentences, and
the codes — `ENOENT`, `EISDIR`, `EACCES` from a mode. `src/state/fs/shell.test.ts` covers the port against the real
tree; do not duplicate that here.

## Adding a command

1. `src/vfs/bin/<name>.ts` with `usage`, `summary` and `run`.
2. A `*.test.ts` beside it, using `testContext`.
3. Import it into `registry.ts` and add it to `builtIns`; the description, `help` and the "command not found" list
   update themselves, and the list stays sorted so a diff touches one line.
4. An ontology entry (`ontology.yml`, under `filesystem`) if the concept is new.
5. If the command needs a fact about the machine, it comes from `ctx.env` (see `uname`, which reads `KERNEL`, `RELEASE`
   and `MACHINE`). Never read `chrome.*` or storage from a command, and never invent a value: `unknown` is a better
   answer than a plausible wrong one.
