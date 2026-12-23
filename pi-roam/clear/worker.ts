// The plugin on a session's worker: `ClearContext`, for whom the session's agent thing gives Configure.

import { defineFacet, invalid, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { clearContext } from "./clear.ts";
import { ClearContext } from "./own.ts";

export default defineFacet((host) => {
	host.serve(
		ClearContext,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			return {
				clear: async (ctx) => {
					// A worker just started may still be opening its harness.
					const open = (await until(harness, (found) => found !== undefined, ctx))!;
					const found = await open.durable.conversation(conversationId(conversation), ctx);
					if (found === undefined) throw invalid("args", `clear: no conversation ${conversation} here`);
					await clearContext(open, found, ctx);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(ClearContext) },
	);
});
