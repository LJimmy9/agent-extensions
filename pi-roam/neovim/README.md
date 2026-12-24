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

`<leader>` is Space. `<leader>fk` lists every key, `g?` those of the file viewer, Shift+Tab those of the finder.

| Key | |
| --- | --- |
| `-` | The folder of this file, as text: change a name to rename, write one to make a file, delete a line to throw a file away, then `:w` |
| `<leader>ff` `fg` `fb` `fr` `fc` `fo` | Find files, text in files, open files, recent files, files changed in git, this file's outline |
| `<leader>ss`, Cmd+S | Save |
| `<leader>cq` | Quote the line or the selection to the message box, with a comment if you like. If the chat's tab is hidden behind Neovim's, the text goes in once you show the chat |
| `<leader>cm` | Write a message into the message box |
| `<leader>cc` | Back to the message box |
| `<leader>dd` `dr` `dk` | A file changed on disk while yours is unsaved: compare, take the disk's, keep yours |
| `gl`, `gL` | More cursors |
| `ZR` | Restart Neovim |

Pi's shortcuts win over Neovim's, so Cmd+K or Cmd+1 work from inside. Esc, Tab and Ctrl keys go to Neovim.

On a phone there is a row of keys under the text. Its Ctrl holds for the next key.

## Change it

Everything is in `nvim/`: keys in `nvim/lua/pi/keys.lua`, the file viewer's and the finder's in `files/keys.lua` and `find/keys.lua` beside it, options in `options.lua`, colours in `theme.lua`. Apply the plugin, then press `ZR`: a running Neovim keeps what it started with.

## Move it to another machine

Install Neovim there, then either

- put this folder in a git repository and add its address on Pi's Plugins page (or `pi-roam plugin install <address>`). That machine needs `git` and `npm`, and the address must be an `https` or `ssh` one; or
- copy the folder into that Pi's `plugins` folder and apply.

Nothing in it names this machine. Neovim is looked for on your login shell's PATH, then on Pi's, then in the usual folders. If you install it later, press **Check again** in the pane.

What isn't in the folder: recent files, search history and rescued text, in `jl.neovim/` in Pi's data folder. They belong to the machine, and those of a container go when it is deleted.

## Who may use it

Whoever may use a terminal on the machine: Neovim can run any program. Pi checks this when the pane connects and while it is open. People who may only read see "No access".

## How it works

1. `find-nvim.ts` finds Neovim and remembers where, so that only the first start asks your shell.
2. `running.ts` starts it without a screen, `nvim --headless --clean -u nvim/init.lua --listen <socket>`, one per folder.
3. It starts in one of Pi's kept terminals, only so that it outlives Pi's server.
4. The socket's name comes from the folder, so a new server finds a running Neovim again without a list.
5. `place.ts` is what 2 needs of a machine. For another one than Pi's own, `other-machine.ts` does it through Pi's daemon there, and reaches the socket through `nvim/relay.lua` in a terminal there.
6. `attach.ts` lets a page in, and `pipe.ts` copies bytes between its WebSocket and the socket, unread.
7. `ui/` is a Neovim screen in the page, as other Neovim apps are: it speaks MessagePack-RPC and draws the lines as text.
8. `colors.ts` reads the page's colours, and the theme in `nvim/` is made from them. A new look is followed at once.
9. `editor.ts` keeps the connection. When it breaks, the last picture stays until the next one is there.
10. `neovim-pane.tsx` draws what is around the picture: why there is none, notes, the phone's keys.
11. `composer-link.tsx` is an invisible part of the message box: through it the pane adds quotes and gives it the keyboard. A chat hidden behind Neovim in one group of tabs has no message box; its text waits in `pending.ts`, over a reload too.
12. `nvim/lua/pi/host.lua` is the other end: quotes, unsaved files, going back to the message box.

## Turn it off

On the Plugins page, or `pi-roam plugin off jl.neovim`. Neovims that still run keep your unsaved text, so quit them first (`:qa`).

## Develop

`npm test` runs the server with a real Neovim, and the parts that need none. `NEOVIM_TEST_PODMAN=1 npm test` also tries it in a real container of the container plugin, which it makes and deletes. `test/nvim/` tests the configuration and `test/ui/` draws the page's part by itself. There are no dependencies.
