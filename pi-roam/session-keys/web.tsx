// Session shortcuts on the page: Cmd+1 … Cmd+5 (Ctrl+1 … Ctrl+5 off a Mac) open the 1st … 5th session the coding
// app's rail lists, in the order it shows them (`rail-sessions.ts`). One command whose keys hand the number, as the
// pane grid's Go to tab… does: the person changes or adds keys (and the number each opens) in the keys editor. Its
// handler lives in a section of the rail drawing nothing, so the keys work wherever the coding app shows (its rail
// mounted, also collapsed or in a closed phone drawer) and nowhere else: elsewhere the keys stay the browser's.

import { defineFacet, int, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Command, command, useCommand, useLinks } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { messages } from "./messages.ts";
import { sessionKeysPlugin } from "./plugin.ts";
import { nthRailSession } from "./rail-sessions.ts";

/** How many sessions get a default key: Cmd+1 … Cmd+5. */
const DEFAULT_KEYS = 5;

/** Open session in sidebar: the nth session the rail lists (a key's args, 1 to 9). */
export const OpenRailSession: Command<number> = {
	id: sessionKeysPlugin.id("open-rail-session"),
	title: messages.message("openRailSession"),
	args: int({ min: 1, max: 9 }),
	keys: Array.from({ length: DEFAULT_KEYS }, (_, at) => ({ key: `mod+${at + 1}`, args: at + 1 })),
};

export default defineFacet((_host, self) => {
	command(self, OpenRailSession);
	self.contribute(CodingRailSections, [
		// A body section drawing nothing takes no room (the rail hides an empty section); it only holds the handler.
		{ slot: "body", part: sessionKeysPlugin.id("keys"), order: 1000, component: RailSessionKeys },
	]);
	self.contribute(Translations, messages.translations);
});

/** Handles Open session in sidebar while the rail is mounted; draws nothing. */
function RailSessionKeys() {
	const links = useLinks();
	useCommand(OpenRailSession, (n) => {
		const row = nthRailSession(n);
		// No such row: nothing happens (the press is still taken, so the browser does nothing with it either).
		if (row === undefined) return;
		// Already shown: no history step.
		if (row.link.getAttribute("aria-current") === "page") return;
		links.open({ kind: "workspace", workspace: row.workspace as WorkspaceId });
	});
	return null;
}
