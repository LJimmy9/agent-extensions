// What the page asks a session's worker for: `TurnReview`, one conversation's turns.

import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	oneOf,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { turnReviewPlugin } from "./plugin.ts";

const Count = int({ min: 0 });

/**
 * A turn: all since the answer before, by its answer (its entry and its message's time). `files`: how many files
 * changed; `null` where nothing was compared (outside a git repository without an `edit` or `write`, a turn from before
 * the plugin).
 */
export const Turn = obj({
	entry: Count,
	at: int(),
	calls: Count,
	failed: Count,
	files: union([Count, nul()]),
	added: Count,
	removed: Count,
});
export type Turn = Static<typeof Turn>;

/**
 * A file a turn changed. `path` counts from the repository, else the folder worked in; a file outside has its whole
 * path. `patch` is its unified diff; empty with `cut` set where it is too long to keep.
 */
export const ChangedFile = obj({
	path: str(),
	previous: union([str(), nul()]),
	status: oneOf("added", "modified", "deleted", "renamed"),
	added: Count,
	removed: Count,
	patch: str(),
	cut: bool(),
});
export type ChangedFile = Static<typeof ChangedFile>;

const Status = oneOf("ok", "error", "cancelled");

/** A call a script made. Pi keeps no output of one, only why it failed. */
export const ScriptCall = obj({
	name: str(),
	input: str(),
	status: Status,
	ms: union([Count, nul()]),
	error: str(),
});
export type ScriptCall = Static<typeof ScriptCall>;

/** A call the agent made: `input` is its command, path or arguments, a script's code; `calls` a script's own. */
export const TurnCall = obj({
	id: str(),
	name: str(),
	script: bool(),
	title: str(),
	input: str(),
	output: str(),
	status: Status,
	ms: union([Count, nul()]),
	calls: arr(ScriptCall),
});
export type TurnCall = Static<typeof TurnCall>;

const Of = obj({ entry: Count });

/** One conversation's turns, live, and what one changed and called. Its tick is named as the agent thing's Read. */
export const TurnReview = turnReviewPlugin.remote("review", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { turns: arr(Turn) },
	methods: { files: method(Of, arr(ChangedFile)), calls: method(Of, arr(TurnCall)) },
	ticks: { read: { gives: ["turns", "files", "calls"] } },
});
