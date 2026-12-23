// The plugin's texts people read: `/clear` in the composer's `/` list, the command in the command menu, and why a
// clear didn't happen (said above the message box).

import { clearPlugin } from "./plugin.ts";

export const messages = clearPlugin.messages({
	en: {
		group: "Conversation",
		hint: "Clear the context and start fresh",
		command: "Clear context",
		working: "The agent is still working. Stop it or wait until it is done, then clear.",
		queued: "Messages are still queued. Send or cancel them, then clear.",
		notReady: "The context can't be cleared right now. Try again in a moment.",
		workEnded: "This session's work has ended.",
	},
	de: {
		group: "Unterhaltung",
		hint: "Kontext leeren und neu beginnen",
		command: "Kontext leeren",
		working: "Der Agent arbeitet noch. Stoppe ihn oder warte, bis er fertig ist, und leere dann.",
		queued: "Es warten noch Nachrichten. Sende oder verwirf sie und leere dann.",
		notReady: "Der Kontext lässt sich gerade nicht leeren. Versuche es gleich noch einmal.",
		workEnded: "Die Arbeit dieser Sitzung ist beendet.",
	},
});
