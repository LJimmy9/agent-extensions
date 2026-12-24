// `NeovimTools { session }` on the server: what the session's own agents may read of its Neovim. The rule is a terminal's: they
// may work on the machine, read anew at each call; and only in a folder one of the session's conversations works in. It
// never starts a Neovim.

import { realpath } from "node:fs/promises";
import {
	type Admission,
	type AdmitSelf,
	allow,
	type Caller,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	until,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, givesTo, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import type { Host } from "./host.ts";
import { NeovimTools } from "./own.ts";
import { readRun } from "./read-run.ts";

export function serveTools(facet: FacetHost<PiRoamPrincipal>, host: Host): void {
	facet.serve(
		NeovimTools,
		({ session }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const agents: Caller = { kind: "agent", session };
			return {
				run: async ({ at, asked }, ctx) => {
					if (!(await worksIn(session, at, ctx)))
						throw invalid("args", "neovim: no conversation of this session works in that folder");
					checkMachine(at.machine, agents, await machineAnswer(things, session, at.machine, agents, ctx));
					const machine = await things.answerOf(
						{ workspace: session, thing: at.machine, callerKey: callerKeyOf({ kind: "server" }) },
						ctx,
					);
					if (machine?.kind !== ThisDevice.name) return { kind: "elsewhere" };
					const folder = await realpath(at.folder).catch(() => undefined);
					if (folder === undefined) return { kind: "notRunning" };
					host.start(runtime.value.dataDir, runtime.value.home);
					const socket = await host.running(folder, await things.pi({}, ctx));
					if (socket === undefined) return { kind: "notRunning" };
					const run = await readRun(socket, asked);
					if (run === undefined) return { kind: "notRunning" };
					if (run === "busy" || run === "older") return { kind: run };
					return { kind: "run", run };
				},
			};
		},
		{ admit: admitOwnWorker },
	);
}

/** Whether a conversation of `session`, or the session itself, works in `at`. */
async function worksIn(session: SessionId, at: Location, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	// A call that reached an admitted object has a principal.
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(ctx.principal as PiRoamPrincipal) });
	try {
		const answer = await until(access.answer, (value) => value !== undefined, ctx);
		if (answer === null || answer === undefined) return false;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: answer.agentThing });
		try {
			const { rows } = await until(agent.conversations, (value) => value !== undefined, ctx);
			const own = await until(agent.location, (value) => value !== undefined, ctx);
			return [own, ...rows.map(({ location }) => location)].some(
				(each) => each?.machine === at.machine && each.folder === at.folder,
			);
		} finally {
			agent.release();
		}
	} finally {
		access.release();
	}
}

const NOT_ITS_WORKER: Admission<never> = deny("neovim: a session's own agents only");
const ADMITTED: Admission<Record<string, never>> = allow({});

/** Lets in the session's own worker, while its agents are present there. */
function admitOwnWorker(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	if (principal.kind !== "worker" || principal.session !== session) return constant(NOT_ITS_WORKER);
	const answers = givesTo(self, session, { kind: "agent", session });
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? ADMITTED : NOT_ITS_WORKER));
}
