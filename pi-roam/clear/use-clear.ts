// Whether the reader may clear a conversation, and the clear: one hold per page of the conversation's `ClearContext`.

import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { type Result, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { ClearContext } from "./own.ts";

/**
 * A clear where a composer writes: `none` outside a conversation (a new session's screen) or for a reader without
 * Configure, `unknown` while that can't be told (still loading, the session's worker not reached), else `may` with the
 * clear itself.
 */
export type Clearing =
	| { readonly kind: "none" }
	| { readonly kind: "unknown" }
	| { readonly kind: "may"; readonly clear: () => Promise<Result<unknown>> };

/** A hold reading no member: only what the reader may do. */
const NO_READ = [] as const;
const NONE: Clearing = { kind: "none" };
const UNKNOWN: Clearing = { kind: "unknown" };

/** The clear where `where` writes (see `Clearing`): one object while nothing about it changes. */
export function useClear(where: MentionWhere): Clearing {
	const { session, conversation } = where;
	const here = session !== undefined && conversation !== undefined;
	const hold = useHeld(
		ClearContext,
		here ? { session, conversation: conversation as ConversationKey } : undefined,
		NO_READ,
	);
	const known = hold.kind === "ready" || hold.kind === "unavailable";
	const configure = hold.kind === "ready" ? hold.held.can.configure : undefined;
	// The call names the held Configure, so leaving the session meanwhile doesn't cut it.
	const { overlap } = useAction(configure);
	return useMemo(() => {
		if (!here) return NONE;
		if (!known) return UNKNOWN;
		return configure === undefined ? NONE : { kind: "may", clear: () => overlap((ctx) => configure.clear(ctx)) };
	}, [here, known, configure, overlap]);
}
