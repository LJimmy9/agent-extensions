// `/clear` on the page: in the composer's `/` list below `/compact`, as a message of its own in a session's message
// box, and as Clear context in the command menu.
//
// The composer has no place for a command of a plugin's own, so the plugin stands around it: it replaces the `Composer`
// token with a component that draws the composer the page had (`Components`' entry before ours) and looks at each send
// on its way out. Every way to send (Enter, Send, Send's menu, a queue key) goes through that one `send`.

import { contribute, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, command, componentOf } from "@earendil-works/pi-roam/v1/web";
import { Composer, type ComposerProps, composerPart, SessionComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType } from "react";
import { ClearCommand, clearingComposer, isClearing } from "./clearing-composer.tsx";
import { ClearSource } from "./completion.tsx";
import { messages } from "./messages.ts";
import { clearPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	contribute(host, clearPlugin.id("composer"), (around) => {
		const components = around.registry(Components);
		const ours = around.writable<readonly ReturnType<typeof componentOf>[]>([]);
		let wrapped: ComponentType<ComposerProps> | undefined;
		let beside: unknown;
		around.on(components, async ({ value }) => {
			// Pi's own composer can't be seen while ours stands before it. The session composer comes from the same plugin:
			// a new one means that plugin reloaded, so ours steps aside, and the next call finds the new composer.
			const session = value.get(SessionComposer.name)?.value.component;
			const reloaded = wrapped !== undefined && session !== beside;
			beside = session;
			if (reloaded) {
				wrapped = undefined;
				ours.set([]);
				return;
			}
			// The entry was registered for this token's name with its props (`componentOf`); the registry keeps them erased.
			const shown = value.get(Composer.name)?.value.component as ComponentType<ComposerProps> | undefined;
			// Ours is the one shown (this generation's, or for a moment the one a reload replaces): nothing new to go around.
			if (shown === undefined || isClearing(shown)) return;
			// Another plugin's replacement wins over ours: each entry of ours composes the table anew, so set it once.
			if (shown === wrapped) return;
			wrapped = shown;
			ours.set([componentOf(Composer, clearingComposer(shown), { replaces: true })]);
		});
		around.contribute(Components, ours);
	});
	composerPart(self, {
		slot: "suggestions",
		part: clearPlugin.id("commands"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("group"), source: ClearSource },
	});
	command(self, ClearCommand);
	self.contribute(Translations, messages.translations);
});
