// The clear itself: Durable's plain reset (`pi.reset`, the entry `Conversation.reset()` writes and a handoff writes with
// a note), which starts an empty context and leaves every entry before it where it is. It is stored in the
// conversation, so a restart keeps it, and Pi's transcript draws it as "New context".
//
// Not `reset()` itself: while the agent works that one queues, and then ends the run before its answer. The check that
// nothing runs or waits and the entry's admission are one commit, so nothing starts between them.

import { type Context, forbidden, invalid } from "@earendil-works/pi-roam/v1";
import { type Conversation, InboxDoc, LiveDoc, ResetEntry, type Tx } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { messages } from "./messages.ts";

/**
 * Starts an empty context in `conversation`; nothing where it is empty already (a second clear, a new session). Refused
 * while its agent works (a call asleep or waiting for an answer counts) or messages wait in its queue. Its subagents
 * work on: what they report later is a message of the new context.
 */
export async function clearContext(open: OpenHarness, conversation: Conversation, context: Context): Promise<void> {
	// An admission resumes Durable's scheduler: the agent's parts first, as any send waits for them.
	await open.ready(context);
	if (open.closing) throw forbidden("clear: this session's work ended", { message: messages.message("workEnded") });
	// Another clear may land between the look at the context and the commit: then look again.
	while (!(await cleared(conversation, context)));
}

/** Clears `conversation` unless its context is empty; `false`: another context started meanwhile, nothing written. */
async function cleared(conversation: Conversation, context: Context): Promise<boolean> {
	const started = async (tx: Tx) => (await tx.latestHeadMarker(conversation.id))?.id;
	const before = await conversation.commit(started, context);
	// Not inside the commit: a harness read there would wait for the commit itself.
	if ((await conversation.context(context)).messages.length === 0) return true;
	return conversation.commit(async (tx) => {
		if ((await started(tx)) !== before) return false;
		if ((await tx.doc(LiveDoc, conversation.id)).run !== undefined)
			throw invalid("args", "clear: the agent is working", { message: messages.message("working") });
		// Placed with the reset, a waiting message would start a run in the new context.
		if ((await tx.doc(InboxDoc, conversation.id)).items.some((item) => item.mode !== "write"))
			throw invalid("args", "clear: messages are queued", { message: messages.message("queued") });
		await conversation.admit(tx, { type: "write", entry: { kind: ResetEntry.kind, head: "self" } });
		return true;
	}, context);
}
