# `src/core/fs/bin` — agent guide

The shell's commands. One file per command, one pure function each, and a sibling `*.test.ts`.

## The contract

```ts
export const ls: CommandEntry = {
	usage: 'ls [-l] [path ...]', // the tool description and "command not found" read this
	summary: 'list a directory; -l shows the mode, owner, size and date',
	run: async (argv, ctx) => output(text), // argv[0] is the command's own name
}
```

- **A command is a pure function of `(argv, ctx)`.** `ctx` carries `cwd`, `env`, `fs`, `now` and `maxChars`
  (`../shell/types.ts`). A command never imports `src/state`, never resolves a path itself, and never reads settings:
  the port resolves, the command asks.
- **Paths go to `ctx.fs` unresolved.** `ctx.fs.stat`, `list` and `read` take the path the user typed, so `~` and `..`
  mean one thing in every command.
- **Never format your own POSIX error.** Catch nothing — let the runner turn an `FsError` into
  `cat: cannot open 'x': No such file or directory` with `describeFsError`. A command that wants to keep going after one
  bad path pushes a part instead of throwing.
- **Never refuse in the wrong words.** A bad option is `usageError(command, reason, USAGE)`, which prints the usage
  line; a missing stdin is one sentence naming that there is no stdin. A refusal the model can act on costs one step; a
  generic parse error costs three.
- **Return `CommandOutput`, not a string.** `output(text)`, `failure(text)` (status 1) and `misuse(text)` (status 2) are
  the three shapes in `../shell/output.ts`.
- **Register the command in `registry.ts`.** `COMMANDS` there is the only list, sorted by name: the tool description
  (`SHELL_TOOL_DESCRIPTION`), `help`, the "command not found" line and the terminal all read it, so a command cannot
  ship without being discoverable and the description cannot advertise one that does not exist. `describe.test.ts` fails
  if the two disagree.
- **A new command is discovered, not announced.** Nothing outside `registry.ts` lists commands, and the description is
  generated; there is no second place to update. If a list of names appears anywhere else, it is a bug.
- **`describe.ts` is pure and takes the registry as an argument.** It must not import it: `help` needs the same wording,
  and a module that both read the registry and was read by it would be a cycle. `registry.ts` owns the list,
  `describe.ts` owns the words.

## The shell it is not

No pipes, no redirection, no variables, no command substitution, no stdin, no programs, no network, no `cd`. The parser
refuses each by name (`../shell/parse.ts`), and the tool description says so once. `grep` matches literal text; a
`RegExp` cannot be interrupted, so a pathological pattern would hang the panel.

**`*` and `?` are ordinary characters**, because nothing in this shell expands a glob: they reach the command exactly as
typed, and only `find -name` reads them — through the linear matcher in `../search.ts`, never a `RegExp`. A character
class (`[ab]`) is still refused by name, with the two wildcards to use instead. So a command that takes a path must
_not_ invent glob support; `ls '*.md'` is a file name, not a pattern.

**A recursive walk lives in `../search.ts`, not in a command.** `find` and the file explorer's search box are one
recursion with two matchers: `searchTree` takes `stat`/`list` as a port, bounds the work (`MAX_SEARCH_MATCHES`,
`MAX_SEARCH_PATHS`, `DEFAULT_SEARCH_DEPTH`), reports which bound stopped it, and returns matches and root failures in
the order the walk met them. A second walk would let the command and the page disagree about what is under a directory,
so a new predicate belongs in the command's `matches` callback and a new caller in `src/state/fs/`.

**`mount` is the tree's map, and the only one.** It prints one `mount`-style line per row of `MOUNTS`
(`local-browser-ai on /etc type render (ro) — what the directory holds`), so a new mount is a fact the model can find
without a doc file. There is deliberately no `/proc/mounts` and no shipped manual: a command is named in the tool
description, and a path has to be guessed first.

## Testing

`testing.ts` is an in-memory `ShellFs` and `testing-context.ts` builds a `ShellContext`; both are test-only and nothing
in the app imports them. Use them rather than the stores:

```ts
const ctx = testContext({ '/home/user/Documents/a.md': 'hello\n' })
expect(await cat.run(['cat', 'Documents/a.md'], ctx)).toEqual({ text: 'hello\n', status: 0 })
```

A command with a **multi-letter option** passes it as one word: `find.run(['find', '.', '-name', '*.md'], ctx)`. The
shared `parseArgs` (`../shell/args.ts`) treats a `values` entry longer than one character as a whole-token option
(`-name x`, `-name=x`), so `-name` is never read as `-n ame`; `-l`, `-ln` and `-n 5` behave as they always did.

Test what a model would read: the exact output shape (GNU's columns, headers, blank lines), the refusal sentences, and
the codes — `ENOENT`, `EISDIR`, `EACCES` from a mode. `src/state/fs/shell.test.ts` covers the port against the real
tree; do not duplicate that here.

## Adding a command

1. `src/core/fs/bin/<name>.ts` with `usage`, `summary` and `run`.
2. A `*.test.ts` beside it, using `testContext`.
3. Import it into `registry.ts` and add it to `builtIns`; the description, `help` and the "command not found" list
   update themselves, and the list stays sorted so a diff touches one line.
4. An ontology entry (`ontology.yml`, under `filesystem`) if the concept is new.
5. If the command needs a fact about the machine, it comes from `ctx.env` (see `uname`, which reads `KERNEL`, `RELEASE`
   and `MACHINE`). Never read `chrome.*` or storage from a command, and never invent a value: `unknown` is a better
   answer than a plausible wrong one.
