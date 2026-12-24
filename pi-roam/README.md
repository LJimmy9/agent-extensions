# Pi Roam plugins

Plugins for Pi Roam, Earendil's app for working with agents. Each folder is one plugin with a README of its own.

| Plugin | What it does | Needs |
| --- | --- | --- |
| [autocompact](autocompact/README.md) | Summarizes a conversation's older messages at about 200,000 tokens, also on models that take far more | |
| [background-bash](background-bash/README.md) | An agent waits for long commands and scripts, a message to it ends the wait, and the command goes on in the background | Pi Roam 1.11, Linux for ending detached processes |
| [clear](clear/README.md) | `/clear` in the message box: the agent starts fresh, the session stays | |
| [container](container/README.md) | A button that puts a chat in a Podman container of its own, deleted with the chat | Pi Roam 1.11, Linux with Podman |
| [model-viewer](model-viewer/README.md) | Shows 3D models (GLB, glTF, STL, OBJ, PLY, USDZ) in the File pane | Pi Roam 1.11 |
| [neovim](neovim/README.md) | A real Neovim in a pane beside the chat | Neovim 0.13 or newer, macOS or Linux |
| [quote-selection](quote-selection/README.md) | Select words in the chat or the Changes pane and quote them into your message | |
| [resume-keyboard](resume-keyboard/README.md) | Keeps the message box right above a phone's keyboard, and the keyboard closed when you come back to Pi | a phone |
| [session-keys](session-keys/README.md) | Cmd+1 to Cmd+5 open the first five sessions of the sidebar | the desktop app or an installed web app |
| [swipe-up](swipe-up/README.md) | Swipe up from the message box for a sheet of sessions and projects | a phone |
| [turn-review](turn-review/README.md) | Shows under each answer what its turn changed and which tools it called, to look through and comment on | |

All of them need Pi Roam 1.10 or newer, some a later one as the table says. A plugin's code runs in your Pi with access to all its data, so read it first.

## Install all of them

On Pi's **Plugins** page choose **Add plugin** and enter `https://github.com/LJimmy9/agent-extensions`. The machine needs `git` and `npm`.

Each plugin then has its own switch there: turn off what you don't want.

## Install one

Copy its folder from `pi-roam/` into `~/.config/pi/plugins/` (on Linux too, unless `XDG_CONFIG_HOME` is set) and press **Apply** on the Plugins page.

Use one way or the other. If Pi finds the same plugin in two places, it runs neither, or refuses the install.

## Update

- **Installed from the address:** Pi looks for new commits once a day and offers the update on the Plugins page. It installs nothing by itself, and one update covers all the plugins.
- **Copied:** replace the folder with the new one and apply.

## Licence

[MIT](../LICENSE). Plugins that hold code or icons from others say so in their `THIRD-PARTY-NOTICES.md`.

## Work on them

Pi Roam and its tests need Node 26.15.1 or newer. Run this at the top of the repository:

```sh
npm install --ignore-scripts
npm test --workspaces --if-present
```
