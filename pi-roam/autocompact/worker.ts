// The plugin on a session's worker: follows the models of every model provider the session's agents hold and gives Pi
// the limits of each (`limits.ts`), so a model or a provider added later has its limits without a restart. Pi reads the
// run settings at each request, of the main agent and of subagents alike.

import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	reportError,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	HarnessSettings,
	type InterfaceHeld,
	type RunSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { overridesOf } from "./limits.ts";
import { autocompactPlugin } from "./plugin.ts";

/** A model provider the session's agents hold. */
type Held = InterfaceHeld<typeof ModelProvider>;

/** What is read of a provider's models. */
type Models = Parameters<typeof overridesOf>[0] extends ReadonlyMap<string, infer M> ? M : never;

export default defineFacet((host) => {
	contribute(host, autocompactPlugin.id("worker"), (self) => {
		const settings = self.writable<RunSettings>({});
		self.contribute(HarnessSettings, settings);
		/** Each held provider's models as last seen: kept while its list is read again. */
		const models = new Map<string, Models>();
		const publish = () => settings.set({ compaction: { modelOverrides: overridesOf(models) } });
		const follow = async ({ thing, ref }: Held, context: Context) => {
			const watch = await ref.models.watch(context);
			// Its give was replaced meanwhile: the next one follows it.
			if (context.abortSignal?.aborted === true) return;
			const seen = ({ rows }: { readonly rows: Models }) => {
				models.set(thing, rows);
				publish();
			};
			seen(watch.value);
			watch.start(async (call) => {
				if (call.kind === "value") seen(call.value);
			});
		};
		thingHarness(self, ModelProvider, (things) => ({
			// Called once for each list of held providers: its stop comes before the next one's start.
			again: () => {
				const held = new Set<string>(things.map(({ thing }) => thing));
				for (const provider of [...models.keys()]) if (!held.has(provider)) models.delete(provider);
				publish();
				const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
				for (const one of things) {
					follow(one, context).catch((error: unknown) => {
						// Ended with its give or its provider: nothing to follow.
						if (context.abortSignal?.aborted !== true && one.ref.state.value.kind === "live")
							reportError("autocompact: following a model provider's models", error, BACKGROUND_CONTEXT);
					});
				}
				return cancel;
			},
		}));
	});
});
