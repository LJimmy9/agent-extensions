// When a conversation is compacted, by its model's context window. Pi knows no plain "compact at N": it counts down from
// the end of the window (`reserveTokens` before it a request waits for the summary, and `backgroundTokens` before that
// the summary starts beside the work), so a limit at N takes other numbers for each window.

/** A conversation is compacted from about this many tokens on. Change this one number. Keep it above about 100,000. */
export const COMPACT_AT = 200_000;

/** From this far above `COMPACT_AT` on, the agent waits for the summary. Pi's own distance (`backgroundTokens`). */
export const WAITS_AFTER = 32_768;

/** What Pi keeps free at the end of every window by default (`reserveTokens`). */
const PI_RESERVE = 16_384;

/** The two numbers Pi takes for one model (fields of Durable's `CompactionPolicy`). */
export type Limits = { readonly reserveTokens: number; readonly backgroundTokens: number };

/**
 * The limits of a model with a context of `contextWindow` tokens; `undefined` where Pi's own limits compact it by
 * `COMPACT_AT` already (a smaller window), or its window isn't known.
 */
export function limitsFor(contextWindow: number): Limits | undefined {
	if (!(contextWindow - PI_RESERVE - WAITS_AFTER > COMPACT_AT)) return undefined;
	return { reserveTokens: contextWindow - WAITS_AFTER - COMPACT_AT, backgroundTokens: WAITS_AFTER };
}

/** One model as its provider lists it: what is read of it here. */
type Listed = { readonly model: string; readonly contextWindow: number };

/** The limits of every model in `providers` (each provider's id with its models) that needs its own, as Pi keys them. */
export function overridesOf(providers: ReadonlyMap<string, readonly Listed[]>): Readonly<Record<string, Limits>> {
	const overrides: Record<string, Limits> = {};
	for (const [provider, models] of providers) {
		for (const { model, contextWindow } of models) {
			const limits = limitsFor(contextWindow);
			if (limits !== undefined) overrides[`${provider}/${model}`] = limits;
		}
	}
	return overrides;
}
