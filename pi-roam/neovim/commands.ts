// The plugin's commands. Their handlers stand where the session is drawn (`side-commands.tsx`), and in the pane.

import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type Command, command, EditIcon } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { NeovimIcon } from "./neovim-icon.tsx";
import { neovimPlugin } from "./plugin.ts";

/** Shows the pane and gives it the keyboard; pressed inside it, gives the keyboard back to the message box. */
export const OpenNeovim: Command = {
	id: neovimPlugin.id("open"),
	title: messages.message("open"),
	icon: NeovimIcon,
	keys: ["mod+shift+e", { key: "mod+ctrl+e", platform: "mac" }],
};

/** Opens the File pane's file in Neovim. */
export const EditInNeovim: Command = {
	id: neovimPlugin.id("edit"),
	title: messages.message("edit"),
	icon: EditIcon,
};

/** Ends the folder's Neovim and starts a new one; not while files are unsaved. */
export const RestartNeovim: Command = {
	id: neovimPlugin.id("restart"),
	title: messages.message("restart"),
	icon: NeovimIcon,
};

export function neovimCommands(self: FacetSelf): void {
	command(self, OpenNeovim);
	command(self, EditInNeovim);
	command(self, RestartNeovim);
}
