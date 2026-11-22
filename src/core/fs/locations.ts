/**
 * Where everything in the tree lives.
 *
 * These are **names**, not code: a path, the segment a chat's directory is called, the file a
 * user's instructions are read from. The row that gives a path its mode, its provider and its
 * storage is a mount (`src/vfs/mounts.ts`), and the file a path renders is a document under
 * `src/vfs/<mount>/`. Keeping the names here is what lets `src/core` — the layer below every
 * mount — say "a capture is read at `pages/…`" without importing the tree itself.
 *
 * The tree is the **system**, not an app installed into it. So no path carries the extension's
 * name: `/bin` holds *the* commands, `/usr/share` holds *the* shipped files, and a capture is
 * simply `~/.local/share/pages/…`. Naming the app in the path would say the tree belonged to
 * somebody else's machine.
 */

export const HOME = '/home/user'

/**
 * The shell's commands as files.
 *
 * The one directory in this tree that is exactly what it would be on a Linux machine, because a
 * model's idea of "what can I run" is `ls /bin` — a listing it has read a million times, holding
 * the same names the tool description lists.
 */
export const BIN_DIR = '/bin'

/**
 * The XDG roots, which is where Linux puts exactly these things.
 *
 * `XDG_CONFIG_HOME` holds configuration a user changed; `XDG_DATA_HOME` holds the data that
 * belongs to the system. Both are dot-directories, so `ls ~` does not show them — that is what
 * POSIX does with a dot entry, and the model learns the paths from `mount` rather than from a
 * listing that would lie about the convention.
 */
export const XDG_CONFIG = `${HOME}/.config`
export const XDG_DATA = `${HOME}/.local/share`
export const PAGE_LIBRARY = `${XDG_DATA}/pages`

/**
 * The assistant's memory: a visible directory at a short path.
 *
 * It sits directly under home rather than inside the system's XDG data, because a note is a
 * document the user and the model both work with: `ls ~` shows it, `ls ~/memory` is the list of
 * what has been saved, and `grep "…" ~/memory` reads it with the shell that already exists.
 * There is no memory subsystem any more — a note is one `.md` file per fact, and `remember` is
 * the model's only write into the tree.
 */
export const MEMORY_DIR = `${HOME}/memory`

/**
 * The user's own instructions, appended after the shared system prompt.
 *
 * `0640 user:user` is the whole security story: the model writes notes to `~/memory` but has no
 * write bit on this file, so a page that talks it into one write cannot gain permanent
 * instruction authority over every future chat. `remember` takes no path, so it cannot reach
 * here either. Read once at the start of a run, never rendered or edited by Settings — Settings
 * links to it.
 */
export const USER_SYSTEM_PROMPT_FILE = 'system.md'
export const USER_SYSTEM_PROMPT_PATH = `${HOME}/${USER_SYSTEM_PROMPT_FILE}`

/**
 * The user's own agents and skills.
 *
 * Both sit directly under home rather than deep inside a system directory, because both are
 * *documents the user writes*: `.agents/<name>.agent.md` for an agent, `skills/<name>/SKILL.md`
 * for a skill. A short path is one the user can type into the file browser or an editor, and it
 * is the path the Settings page links to instead of rendering the file itself.
 *
 * `.agents` is a dot-directory and `skills` is not, deliberately: an agent is configuration that
 * changes what the model is, so `ls ~` should not be a list of them; a skill is content the model
 * reads, and it is the one of the two a user is likely to look at often.
 */
export const AGENTS_DIR = `${HOME}/.agents`
export const SKILLS_DIR = `${HOME}/skills`

/**
 * What the assistant is, and the agents and skills that ship with the build: read-only.
 *
 * All three have to be *files the model can read* — the shared prompt is what every agent appends
 * to, an agent's instructions and a skill's procedure are content the user may want to check, and
 * a skill's catalogue names a path the shell opens — so they are rendered from the bundle at the
 * path a Linux package would use, not hidden inside the system's own data. The mount being
 * rendered is what refuses a write, rather than a mode the model could be granted.
 */
export const SYSTEM_SHARE = '/usr/share'
export const BUILTIN_AGENTS_DIR = `${SYSTEM_SHARE}/.agents`
export const BUILTIN_SKILLS_DIR = `${SYSTEM_SHARE}/skills`

/**
 * The shared system prompt, at the path a Linux package puts documentation.
 *
 * One file rather than a setting: it is a contract with the code (a page is a file, read it with
 * `toc`), so it follows the build exactly as the agents and skills do, and the user reads it
 * instead of a rendering of it. Settings → Context links here.
 */
export const SYSTEM_PROMPT_FILE = 'system.md'
export const SYSTEM_PROMPT_PATH = `${SYSTEM_SHARE}/${SYSTEM_PROMPT_FILE}`

export const CHAT_ROOT = '/var/chats'
export const SCRATCH = '/tmp'

/**
 * The open chat's pages, as they are right now.
 *
 * A page block is frozen at capture, because a past turn is never rewritten — so the page as
 * it is *today* needs a place of its own, or a user has to add the same page again to ask a
 * question about the version on screen. One file per handle, rendered on read from the tab:
 * `p1` is `/live/p1.md`, and the shell reads it exactly as it reads a capture.
 *
 * It is a mount rather than a tool because reading a document already has a reader. The model
 * learns the path from the open-tab note and from `mount`, and pays nothing for it.
 */
export const LIVE_DIR = '/live'

/**
 * The directory name for one chat.
 *
 * A chat's id is a number (`allocateChatId`), which is what a path segment should be: the path
 * is in the working-directory echo of every shell result, so every character there is paid for
 * on every command. A `chat_` prefix is dropped rather than kept, because `/var/chats/` already
 * says what it would. That is also what lets a chat stored by an earlier build — whose id was
 * `chat_<uuid>` — keep a path of exactly the same shape.
 *
 * Anything outside the character set a path segment can hold is replaced, so a stored id can
 * never introduce a separator or a traversal.
 */
export function chatSegment(conversationId: string): string {
	const bare = conversationId.replace(/^chat_/, '').replace(/[^A-Za-z0-9._-]/g, '-')
	return bare === '' || bare === '.' || bare === '..' ? '_' : bare
}

/** The directory of one chat. Everything below it is that chat's alone. */
export function chatDirectory(conversationId: string): string {
	return `${CHAT_ROOT}/${chatSegment(conversationId)}`
}

/**
 * The directory a chat keeps its captured pages in.
 *
 * Inside the chat, one directory per host and one per path segment, so a capture is named by the
 * address it came from: `cat pages/example.com/pricing-…md`. It is a projection of the chat's page
 * records exactly as `pastes/` is, so no file is written at capture time.
 */
export const PAGE_DIR = 'pages'

/**
 * The directory a chat keeps its pasted texts in.
 *
 * Inside the chat rather than in the shared page library: a captured page can belong to several
 * chats, while a paste was typed into one, so there is nothing to share and no symlink to keep.
 * The relative name (`pastes/<file>.md`) is what a block prints and what the shell resolves
 * against the chat directory, which is the model's working directory.
 */
export const PASTE_DIR = 'pastes'
