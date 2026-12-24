// What another plugin may read: the commands and scripts of a session that take long, live. It holds `RunningCalls` of
// the session on its page (`useHeld`) or worker; without this plugin nothing serves it.

import { arr, int, nul, obj, oneOf, Session, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { backgroundBash } from "./plugin.ts";

/** A command or script that has run for more than 30 seconds and still runs. */
export const RunningCall = obj({
	/** The job's id, the same as long as it runs. */
	id: str(),
	/** Whose it is, and its name when that is a subagent (a subagent's subagent too); `null` for any other agent. */
	conversation: ConversationKey,
	agent: union([str(), nul()]),
	kind: oneOf("command", "script"),
	/** Its first line, at most 121 characters. */
	command: str(),
	/** Milliseconds since 1970, by the machine Pi runs on. */
	startedAt: int(),
	/** Why it takes longer, in the agent's words: plain text, one line, at most 301 characters. `null`: not said. */
	reason: union([str(), nul()]),
	/** `background`: started to go on there, as a server. `waiting`: any other, also while its agent does something else. */
	state: oneOf("waiting", "background"),
});
export type RunningCall = Static<typeof RunningCall>;

/** A session's long calls, oldest first; one is gone when it ends. Read is the agent thing's: who sees the transcript. */
export const RunningCalls = backgroundBash.remote("running", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { calls: arr(RunningCall) },
	methods: {},
	ticks: { read: { gives: ["calls"] } },
});
