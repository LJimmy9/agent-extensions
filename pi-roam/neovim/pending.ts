// Text for a message box that isn't in the page: a chat hidden behind Neovim in one group of tabs has none. It waits
// here, by conversation, over a reload too, until the box is back (`composer-link.tsx`).

import { type Host, type SessionId, str } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin, type SlotHandle, slotOf } from "@earendil-works/pi-roam/v1/web";
import { neovimPlugin } from "./plugin.ts";

/** The person's own words: given up last on a full storage. */
const Pending = plugin(neovimPlugin.name).pageSlot<string>("pending", {
	initial: "",
	stored: { version: 1, schema: str(), evict: "last" },
});

export function pendingOf(host: Host, session: SessionId, conversation: ConversationKey): SlotHandle<string> {
	return slotOf(host, Pending, `${session}/${conversation}`);
}

/** `text` after what is there, a blank line between. */
export function after(before: string, text: string): string {
	return before.trim() === "" ? text : `${before}\n\n${text}`;
}
