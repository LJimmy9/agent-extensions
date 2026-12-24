## [Unreleased]

### Added

- Sessions that work in a container or on an SSH host: Neovim runs on that machine and opens its files. It needs Neovim 0.13 or newer there.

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
