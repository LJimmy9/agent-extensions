## [Unreleased]

### Added

- `:Compile` runs a command while you edit, shows its output below, and puts the errors into the quickfix list as they come. `:Recompile` runs it again, `:CompileStop` stops it; the keys are under `<leader>r`. It runs in the current folder, so `:cd`, `:tcd` and `:lcd` choose where; `:Recompile` stays where the last run was. The project's changed files are saved first, and those of the folder it runs in; if one can't be, nothing runs.
- Agents can read what the last `:Compile` came to in the Neovim of their folder: command, result, errors and output. They can't start or stop one. "Read the output of :Compile" in the settings turns it off.
- Sessions that work in a container or on an SSH host: Neovim runs on that machine and opens its files. It needs Neovim 0.13 or newer there.
- `p` and `P` put what you last copied anywhere, also when Neovim runs in a container, on an SSH host, or Pi is opened from another device. The browser reads your clipboard only when you press the key, at most once for each press, and asks you the first time. In Chrome, Edge and other browsers made of Chromium; elsewhere, and when you refuse, `p` gives what was last yanked, deleted or pasted in Neovim, and the paste shortcut works as before.
- Brackets and quotes come in pairs while you type: `(`, `[`, `{`, `"`, `'`, `` ` ``, “ and ‘ put their other end behind the cursor, and typing that end steps over it. Backspace in an empty pair deletes both, Enter between brackets opens an indented line. None comes before a word, for an apostrophe, for a third quote in a row, or in what you paste. To turn it off, remove its lines in `nvim/lua/pi/keys.lua`.
- Esc in normal mode goes back to one cursor when there are more. Without more cursors it does what it did.

### Changed

- `gl` leaves a cursor on this word and goes to its next match, so pressing it again adds the next one. `Q` adds or removes a single cursor, which `gl` did before.
- `gl` and `gL` tell capitals apart: on `foo` they leave out `Foo` and `FOO`, and so do `n` and `N` after them. Searches with `/` still follow `ignorecase` and `smartcase`.
- `gL` on a selection puts a cursor on every place in the file with the selected text, taken literally, and keeps each selected: `gLc` changes them all. Before, it took the word under the cursor, only inside the selection; Neovim's own `zq*` on a selection still does that.
- The first `]q` after a run opens the run's first place. In other lists `]q` does what it did.
- The phone's row of keys is made of Pi's own buttons, as the terminal's is: its colours, its press, and full height. "Start again" and the like are as high on a phone as Pi's.
- The mark before a wrapped line is `›`, which Pi's code font has.
- `m` also goes between quotes: `"`, `'`, `` ` ``, “ ” and ‘ ’, in the cursor's line. Brackets, words such as `if` and `end`, and counts work as before.
- `m` and `M` also work after `d`, `c` and `y`: `dm` on a quote deletes the string with its quotes. Where `m` finds no partner, nothing is deleted.
- `M` tells capitals apart: on `foo` it leaves out `Foo` and `FOO`, and so do `n` and `N` after it. `*` and searches with `/` still follow `ignorecase` and `smartcase`.
- The picture fades with Pi's own timing and strength while the connection is lost.

### Security

- Neovim no longer gets your clipboard just because you go into the pane. Before, when Pi wasn't opened on the device itself and the browser already allowed reading the clipboard, going into the pane handed its text to Neovim, also in a container, on an SSH host, or in a Neovim that others share. Now it gets the clipboard only when you paste or press `p`.

## [0.1.2]

### Security

- Searching a folder no longer starts programs that its git repository names. Before, a repository from somebody else could run a program of its choice when you opened "Files changed in git", or the file list on a machine without `rg` and `fd`. Changes inside a submodule's files are no longer listed, and a filter that only this repository sets up is not applied.
- A file no longer sets editor options through a modeline (`vim: set …` in its text).

### Fixed

- Several Neovims that start at the same moment no longer fail to make their folders (`E739`).

## [0.1.1]

### Fixed

- `:w!` asks before it writes over a text you have not seen, a strip says so when a file is deleted after "Keep mine", and an error in the background no longer costs a key while a question is open.

## [0.1.0]

### Added

- A real Neovim in a pane beside the chat, drawn by the page in Pi's own font and colours.
- A built-in configuration without packages: a file viewer you edit like text, a fuzzy finder, a status line, and the keys in `nvim/lua/pi/keys.lua`. Your own Neovim configuration is not read.
- One Neovim per project folder. It keeps running, with unsaved text, while the page reloads, the plugin is updated or Pi restarts.
- "Edit in Neovim" for the file shown in the File pane, quotes from Neovim to the message box, and "Restart Neovim".
- A row of keys for phones: Esc, Ctrl, Tab, Space, arrows, `:`, `/` and `-`.
- A way out when Neovim hangs: "Restart Neovim" interrupts it, and "End it" replaces it, keeping unsaved text.
- When Neovim dies, the pane stays with "Start again", and what is typed meanwhile goes nowhere.
