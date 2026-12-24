// The plugin on a session's worker: the agents' tool that reads what `:Compile` came to, while its switch is on.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { NEOVIM_SWITCHES, NeovimToolsKind } from "./contract.ts";
import { neovimPlugin } from "./plugin.ts";
import { neovimTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, NeovimToolsKind, {
		description:
			"The user's Neovim: read the command they ran last with :Compile, its errors and output " +
			"(“look at the compile errors”, “why did the build fail”).",
		names: NEOVIM_SWITCHES,
		seed: "Neovim",
	});
	// Registries are read by an object of its own, not by the facet's setup.
	contribute(host, neovimPlugin.id("agent"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		const harness = self.registry(SessionHarness);
		switchedTools(
			self,
			NeovimToolsKind,
			neovimTools(session, async (conversation, context) =>
				harness.value?.location(conversationKey(conversation), context),
			),
		);
	});
});
