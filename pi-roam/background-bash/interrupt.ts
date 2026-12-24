// A message to an agent ends its waits. Pi places a queued steer after the tool round under way, so a call that waits
// for a command, a script or a job must return for the agent to read it. Every waiting call watches the conversation's
// inbox itself: one message ends them all, those of other tools excepted.

import { type Context, withCancel } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { InboxDoc, type InboxItem, type InboxState, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { backgroundBash } from "./plugin.ts";
import { CHECK_IN } from "./texts.ts";

type Api = Pick<ToolExecutionApi, "watchDoc" | "commit" | "conversationId">;

/**
 * Whether queued `item` ends a wait. Only what Pi places after the round does: a `followUp` waits for the run's end, and
 * a queued write (a compaction's summary) says nothing to the agent. Of the plugins' own steers only a job's result
 * does: a check-in is no news to an agent that waits already.
 */
export function interrupts(item: Readonly<InboxItem>): boolean {
	if (item.mode !== "steer") return false;
	const author = inputAuthor(item.entry);
	if (author?.kind !== "plugin") return true;
	const parts = item.content as readonly { readonly text?: string }[];
	return author.plugin === backgroundBash.name && !parts.some(({ text }) => text?.startsWith(CHECK_IN));
}

/**
 * Runs `wait`, and cancels it when a message comes, or is there already, `after` ms from now or later; answers what it
 * came to, or `message`. `came` runs with the message itself, before anything else can happen.
 */
export async function unlessMessage<T>(
	api: Api,
	after: number,
	wait: (context: Context) => Promise<T>,
	context: Context,
	came?: () => void,
): Promise<T | "message"> {
	const waiting = withCancel(context);
	let message = false;
	let over = false;
	const see = ({ items }: Readonly<InboxState>) => {
		if (over || message || !items.some(interrupts)) return;
		message = true;
		came?.();
		waiting.cancel(new Error("A message came"));
	};
	const watch = async () => {
		const open = () => api.watchDoc(InboxDoc, api.conversationId, waiting.context);
		let inbox = await open();
		if (inbox === undefined) {
			// Only a document that is there can be watched.
			await api.commit((tx) => tx.doc(InboxDoc, api.conversationId).then(() => undefined), waiting.context);
			inbox = await open();
		}
		inbox?.start(async (call) => {
			if (call.kind === "value") see(call.value);
		});
		if (inbox !== undefined) see(inbox.value);
	};
	// Not before `after`, so a short command costs no watch.
	const timer = setTimeout(() => {
		// It fails when the wait is over or the session closes; the wait ends without it.
		watch().catch(() => {});
	}, after);
	try {
		return await wait(waiting.context);
	} catch (error) {
		if (message && context.abortSignal?.aborted !== true) return "message";
		throw error;
	} finally {
		over = true;
		clearTimeout(timer);
		// Ends the watch too.
		waiting.cancel(new Error("No longer waiting"));
	}
}
