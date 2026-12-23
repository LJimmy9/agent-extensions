// Where a session works: the location of its own agent, which is the folder Neovim opens.

import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";

export type SessionWhere =
	| { readonly kind: "loading" }
	| { readonly kind: "somewhere"; readonly location: Location }
	| { readonly kind: "nowhere" }
	| { readonly kind: "failed"; readonly error: string };

const LOCATION = ["location"] as const;

export function useSessionWhere(session: SessionId): SessionWhere {
	const agents = useThings(session, { kind: AgentKind });
	// The nearest one comes last; one from further up isn't the session's own.
	const nearest = agents.kind === "ready" ? agents.rows.at(-1) : undefined;
	const own = nearest?.from === null ? idOf(AgentKind, nearest) : undefined;
	const agent = useThing(AgentKind, session, own, LOCATION);
	const location = agent.kind === "ready" ? agent.held.data.location : null;
	const machine = location?.machine;
	const folder = location?.folder;
	const error = agents.kind === "failed" ? agents.error : agent.kind === "failed" ? agent.error : undefined;
	const loading = agents.kind === "loading" || (own !== undefined && agent.kind === "loading");
	return useMemo((): SessionWhere => {
		if (error !== undefined) return { kind: "failed", error };
		if (loading) return { kind: "loading" };
		if (machine === undefined || folder === undefined) return { kind: "nowhere" };
		return { kind: "somewhere", location: { machine, folder } };
	}, [error, loading, machine, folder]);
}
