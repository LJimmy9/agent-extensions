// The page facet: the pane as a side entry of every session, its commands, and the part of the message box that lets the
// pane reach it.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { neovimCommands } from "./commands.ts";
import { ComposerLink } from "./composer-link.tsx";
import { NeovimPane as Token } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { NeovimIcon } from "./neovim-icon.tsx";
import { NeovimPane, NeovimTabName } from "./neovim-pane.tsx";
import { neovimPlugin } from "./plugin.ts";
import { NeovimCommands } from "./side-commands.tsx";

/** The pane has nothing to say in the address; a tab's name needs a shape all the same. */
const noRoute: RouteShape<undefined> = { parse: () => ({ value: undefined, inner: [] }), format: () => [] };

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: Token,
			title: messages.message("title"),
			icon: NeovimIcon,
			component: NeovimPane,
			route: noRoute,
			tabName: NeovimTabName,
			commands: NeovimCommands,
			// Hidden, it stays connected at no cost, and is there at once when shown again.
			keepMounted: true,
		}),
	]);
	composerPart(self, { slot: "controls", part: neovimPlugin.id("link"), component: ComposerLink });
	neovimCommands(self);
	self.contribute(Translations, messages.translations);
});
