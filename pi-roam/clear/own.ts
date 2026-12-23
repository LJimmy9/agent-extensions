// What the page asks a session's worker for: `ClearContext`, one conversation's clear.

import { method, obj, Session, SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { clearPlugin } from "./plugin.ts";

/**
 * Clears one conversation of a session (the main one or a subagent's), on the session's worker: `clear` starts a new,
 * empty context there, refused while the agent works or messages wait in its queue. Its one tick is named as the agent
 * thing's Configure, so who may compact a conversation by hand may clear it (`admitBySessionAccess`), and nobody else.
 */
export const ClearContext = clearPlugin.remote("context", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { clear: method() },
	ticks: { configure: { gives: ["clear"] } },
});
