# Neovim

A real Neovim in a pane beside the chat. It looks like the rest of Pi, brings its own configuration, and keeps running when you reload the page or restart Pi.

## Needs

- **Neovim 0.13 or newer** on the machine the session works on: the device Pi runs on, a container, or an SSH host. macOS or Linux. No packages, no icon font, nothing is downloaded.
- Searching in files works without anything else, and faster where `rg` is installed.
- On another machine, Neovim runs there and opens that machine's files. The first time, Pi puts this plugin's `nvim/` folder into its own data folder there. Nothing else goes there, and none of your files or sign-ins do. Windows machines can't be used, and the pane says so.

Your own Neovim configuration, plugins and state are neither read nor changed.

## Open it

| Key | |
| --- | --- |
| Cmd+Shift+E, or Ctrl+Cmd+E (elsewhere Ctrl+Shift+E) | Opens the pane and goes into it. Pressed in it, goes back to the message box. |
| `:q` in the last window | Ends Neovim and closes the pane |

It is also under **+** beside the tabs, and in the command palette with **Edit in Neovim** (the file the File pane shows) and **Restart Neovim** (not while files are unsaved).

Closing the tab only hides Neovim: your files stay open in it. All sessions that work in the same folder share one Neovim. A dot on the tab means unsaved files.

If Neovim hangs, press Ctrl+C. If that doesn't help, use **Restart Neovim**: it sends Ctrl+C itself and, when Neovim still takes no keys, offers **End it**. That ends the program and starts a new one. Unsaved text is copied about 0.4 seconds after each change; `:Rescued` brings it back.

Only quitting (`:q`, `:qa!`, `ZZ`, `:cq`) closes the pane. When Neovim crashes, is killed or is ended from another page, the pane stays and offers **Start again**; what you type until then goes nowhere, and never to the message box.

## Keys

`<leader>` is Space. `<leader>fk` lists every key, `g?` those of the file viewer and of a command's output, Shift+Tab those of the finder.

| Key | |
| --- | --- |
| `-` | The folder of this file, as text: change a name to rename, write one to make a file, delete a line to throw a file away, then `:w` |
| `<leader>ff` `fg` `fb` `fr` `fc` `fo` | Find files, text in files, open files, recent files, files changed in git, this file's outline |
| `<leader>ss`, Cmd+S | Save |
| `m` | To the other end of a pair, and back: brackets, `if` and `end` and the like as `%`, and quotes `"` `'` `` ` `` “ ” ‘ ’. From elsewhere, to the partner of the first end at the cursor or after it: before a string to its last quote, inside one to its first. `dm`, `cm`, `ym` take both ends. Quotes pair within one line only |
| `M` | The next match of this word, or of the selection, as `*`, but capitals count: on `foo` it leaves out `Foo`. `M` again or `n` goes on, `N` goes back, `3M` takes the third |
| `<leader>cq` | Quote the line or the selection to the message box, with a comment if you like. If the chat's tab is hidden behind Neovim's, the text goes in once you show the chat |
| `<leader>cm` | Write a message into the message box |
| `<leader>cc` | Back to the message box |
| `<leader>dd` `dr` `dk` | A file changed on disk while yours is unsaved: compare, take the disk's, keep yours |
| `<leader>rc` `rr` `rs` `ro` | Run a command, run it again, stop it, show or hide its output |
| `]q`, `[q` | The next and the previous place it named |
| `gl` | Leave a cursor on this word and go to its next match; again for one more, `3gl` for three. On a selection: a cursor on every line |
| `gL` | A cursor on every match of this word. On a selection: on every place in the file with the same text, also inside words, and each stays selected, so `gLc` changes the selected text everywhere (`d` deletes, `A` adds behind it). `V` takes whole lines only. `gl` and `gL` tell capitals apart: on `foo` they leave out `Foo` |
| `Q` | Add or remove a single cursor here |
| Esc | Back to one cursor; from insert or visual mode, press it twice. `gQ` brings the others back |
| `ZR` | Restart Neovim |

**Pairs:** in insert mode `(` `[` `{` `"` `'` `` ` `` “ ‘ also put their other end behind the cursor, and typing that end steps over it. Backspace in an empty pair deletes both. Enter between brackets opens an indented line, with the closing one below.

- One alone comes before a word or something else to enclose, after a `\`, for an apostrophe, at the end of a string, for the third of `"""` or ` ``` `, and for `'` in Rust.
- With more cursors, a pair comes only where it is right at all of them.
- Only in the text of files: not in the finder, the file viewer, the command line or Replace mode, and never in what you paste.
- To turn it off, remove its lines in `nvim/lua/pi/keys.lua`.

Pi's shortcuts win over Neovim's, so Cmd+K or Cmd+1 work from inside. Esc, Tab and Ctrl keys go to Neovim.

**Copy and paste:** when you open Pi on the device it runs on and work in that device's files, `y` and `p` use its clipboard. Otherwise (Pi opened from another device, a container, an SSH host) what you yank goes to your clipboard, and there are two ways back:

- **Paste** with Cmd+V, or Ctrl+Shift+V off the Mac. Works in every browser.
- **`p` or `P`** puts what you copied last, in Neovim or anywhere else, in Chrome, Edge and other browsers made of Chromium. Counts, `"+p`, `"*p`, `gp`, `]p`, `zp` and the like work too.

When `p` reads your clipboard:

- Only when you press the key yourself, in normal or visual mode, and only once for each press. Going into the pane, clicking, a macro, a plugin, an agent or another page on the same Neovim never reads it, nor does a `p` you type as text or as in `fp`, `ip` and `"ap`.
- Not when you deleted or yanked something since you last came into the pane: then that is the newest, and `p` puts it.
- The text goes only to the Neovim of this pane. Whoever shares that Neovim, or can use its machine, can see it there, as with a paste. Neovim itself says whether a `p` is a put, so don't press `p` in one you don't trust.

The first time, the browser asks whether Pi may see your clipboard. That `p` doesn't wait: it puts what Neovim has, and the next one after you allow it puts the clipboard. If you refuse or leave the question open, `p` doesn't ask again until you reload the page, and gives what was last yanked, deleted or pasted in Neovim. So it does in Firefox and Safari, which would want a click for every `p`, on a page without https, on a phone or tablet, and when the clipboard holds no text or doesn't answer within half a second.

Good to know:

- If you deleted something, left the pane and came back, Neovim can't tell whether an older text in the clipboard that it hasn't seen yet was copied before or after. It takes the clipboard; `u` and `"1p` bring a deleted line back.
- If you copy the very same text again after deleting something, `p` takes the clipboard for unchanged and puts what you deleted. Paste instead.
- The dot, `@q`, `:put` and Ctrl+R in insert mode use what Neovim got last and don't read the clipboard.
- If you map `p` yourself, it reads the clipboard only when the mapping begins with a put, such as ``p`]``. One that runs a function or a command uses what Neovim has.

On a phone there is a row of keys under the text. Its Ctrl holds for the next key.

## Run a command

`:Compile make` runs the command in the current folder while you go on editing. Without a command it asks, with the last one of that folder filled in, or else the last one you ran.

The current folder is the one you set with `:cd`, for a tab page with `:tcd`, or for a window with `:lcd`; `:pwd` shows it. For example, after `:cd hello`, `:Compile make` runs in `hello`. `:Recompile` stays in the folder of the last run, which the output names at its top. From the output or another list, the folder is that of the window you edit in.

| Command | |
| --- | --- |
| `:Compile [command]` | Runs it with your shell. If one still runs, asks whether to stop it. |
| `:Recompile` | The last command again, in the folder it ran in. One that still runs is stopped first. |
| `:CompileStop` | Stops it and everything it started |

- **Output** appears in a window below and follows the end until you scroll up. In it, Enter opens the place a line names, `]]` and `[[` go to the next and previous one, `r` runs again, `s` stops, `q` hides the window while the command runs on. The status line shows how it stands, and Neovim says how it ended when the output is not in sight.
- **Errors** go into the quickfix list as they come, so `]q`, `[q` and `:copen` work from anywhere. After a run, the first `]q` opens the first place. All runs share one list; yours stay (`:colder`).
- **Known formats:** gcc, clang, make, ninja, tsc, eslint, biome, node, cargo, go, pytest and Python. Your own `errorformat` goes first. Only files that exist are listed.
- **Saving:** changed files of the project folder, and of the folder the command runs in, are saved first. If one can't be, because it changed on disk for example, none is saved, nothing runs, and Neovim says why.
- **Limits:** the last 10,000 lines and the first 2,000 places are kept. The output says when lines were dropped.
- The last command of each folder is remembered, also when Neovim ends, and never runs by itself. Quitting Neovim stops a running command.

### Let the agent read it

Ask "look at the compile errors" or "why did the build fail". The session's agent then reads the last run in the Neovim of its folder: command, result, places and output, also while it runs. This works in containers and on SSH hosts too. It can't start or stop a command, nor read anything else in Neovim.

- The output may hold secrets that the command printed. To keep agents from reading it, turn off **Read the output of :Compile** in the **Neovim** agent tools, in the settings of Pi, a project or a session.
- The output is not written to disk. Once Neovim ends, there is nothing left to read.
- Neovim can't answer while it waits for a key, at a question for example. The agent then gives up after 3 seconds and says so.

## Change it

Everything is in `nvim/`: keys in `nvim/lua/pi/keys.lua`, those of the file viewer, the finder and a command's output in `files/keys.lua`, `find/keys.lua` and `compile/keys.lua` beside it, options in `options.lua`, colours in `theme.lua`. Apply the plugin, then press `ZR`: a running Neovim keeps what it started with.

## Move it to another machine

Install Neovim there, then either

- put this folder in a git repository and add its address on Pi's Plugins page (or `pi-roam plugin install <address>`). That machine needs `git` and `npm`, and the address must be an `https` or `ssh` one; or
- copy the folder into that Pi's `plugins` folder and apply.

Nothing in it names this machine. Neovim is looked for on your login shell's PATH, then on Pi's, then in the usual folders. If you install it later, press **Check again** in the pane.

What isn't in the folder: recent files, search history, each folder's last command and rescued text, in `jl.neovim/` in Pi's data folder. They belong to the machine, and those of a container go when it is deleted.

## Who may use it

Whoever may use a terminal on the machine: Neovim can run any program. Pi checks this when the pane connects and while it is open. People who may only read see "No access". Agents may read a command's output where they may work on the machine, and only in the folder their session works in.

## How it works

1. `find-nvim.ts` finds Neovim and remembers where, so that only the first start asks your shell.
2. `running.ts` starts it without a screen, `nvim --headless --clean -u nvim/init.lua --listen <socket>`, one per folder.
3. It starts in one of Pi's kept terminals, only so that it outlives Pi's server.
4. The socket's name comes from the folder, so a new server finds a running Neovim again without a list.
5. `place.ts` is what 2 needs of a machine. For another one than Pi's own, `other-machine.ts` does it through Pi's daemon there, and reaches the socket through `nvim/relay.lua` in a terminal there.
6. `attach.ts` lets a page in, and `pipe.ts` copies bytes between its WebSocket and the socket, unread.
7. `ui/` is a Neovim screen in the page, as other Neovim apps are: it speaks MessagePack-RPC and draws the lines as text. When you press `p` it asks `nvim/lua/pi/clipboard.lua` whether that is a put, reads the clipboard, hands it over and only then sends the `p`; keys typed meanwhile wait behind it.
8. `colors.ts` reads the page's colours, and the theme in `nvim/` is made from them. A new look is followed at once.
9. `editor.ts` keeps the connection. When it breaks, the last picture stays until the next one is there.
10. `neovim-pane.tsx` draws what is around the picture: why there is none, notes, the phone's keys.
11. `composer-link.tsx` is an invisible part of the message box: through it the pane adds quotes and gives it the keyboard. A chat hidden behind Neovim in one group of tabs has no message box; its text waits in `pending.ts`, over a reload too.
12. `nvim/lua/pi/host.lua` is the other end: quotes, unsaved files, going back to the message box.
13. `nvim/lua/pi/compile/` runs commands: `run.lua` the program and what it starts, `format.lua` finds the places, `output.lua` shows it.
14. `tools.ts` is the agent's tool. It asks `tools-object.ts` on the server, which checks access and has `read-run.ts` call one fixed function in a Neovim that already runs.

## Turn it off

On the Plugins page, or `pi-roam plugin off jl.neovim`. Neovims that still run keep your unsaved text, so quit them first (`:qa`).

## Develop

`npm test` runs the server with a real Neovim, and the parts that need none. `NEOVIM_TEST_PODMAN=1 npm test` also tries it in a real container of the container plugin, which it makes and deletes. `test/ui/` draws the page's part by itself. There are no dependencies.

`npm run test:nvim` tests the configuration in `test/nvim/`, with the `nvim` on your PATH. It takes about 20 seconds on a fast machine: each test is a process of its own, as many at a time as there are cores, 16 at most. The few that measure speed run last, one by one.

- `npm run test:nvim -- find: files` runs only the tests with these words in their name.
- `PI_TEST_JOBS=4` sets how many run at a time.
- In a test, `e:type(keys)` returns once Neovim has done what the keys set off and rests, and `e:wait_for(check)` waits for more. A fixed `vim.wait()` is only for what must not happen.
