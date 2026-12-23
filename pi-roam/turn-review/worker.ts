// The plugin on a session's worker: it keeps each turn's calls and changed files (`book.ts`) and serves them.

import { contribute, defineFacet, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	defineExtension,
	GenerationTask,
	hook,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { TurnBook } from "./book.ts";
import { TurnReview } from "./own.ts";
import { turnReviewPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	// The conversations' line of work is one for the worker: what the hooks write is what the remote reads.
	let harnessNow: () => OpenHarness | undefined = () => undefined;
	const book = new TurnBook(() => harnessNow());
	contribute(host, turnReviewPlugin.id("harness"), (part) => {
		const harness = part.registry(SessionHarness);
		harnessNow = () => harness.value;
	});
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: turnReviewPlugin.id("turns"),
			hooks: [
				hook(ToolTask, {
					beforeTool: async (call, api, context) => {
						await book.before(api.conversationId, call, context);
						return undefined;
					},
				}),
				hook(GenerationTask, { onRunEnd: ({ first }, api) => book.end(api.conversationId, first) }),
			],
		}),
	]);
	host.serve(
		TurnReview,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			self.retryOn(harness);
			const id = conversationId(conversation);
			const kept = self.follow(harness, async (open, observer: Parameters<typeof book.observe>[2], ctx) => {
				if ((await open.durable.conversation(id, ctx)) === undefined) return { value: null, detach: () => {} };
				return book.observe(open, id, observer, ctx);
			});
			const open = async (ctx: Parameters<typeof until>[2]) =>
				(await until(harness, (found) => found !== undefined, ctx))!;
			const turns = self.derive([kept], ([value]) =>
				(value?.items ?? []).map(({ first: _first, ...turn }) => ({ ...turn })),
			);
			return {
				turns: () => turns,
				files: async ({ entry }, ctx) => book.files(await open(ctx), id, entry, ctx),
				calls: async ({ entry }, ctx) => book.calls(await open(ctx), id, entry, ctx),
			};
		},
		{ admit: admitBySessionAccess(TurnReview) },
	);
});
