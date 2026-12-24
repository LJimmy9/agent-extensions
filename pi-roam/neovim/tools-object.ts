// `NeovimTools { session }` on the server: what the session's own agents may read of its Neovim. The rule is a terminal's: they
// may work on the machine, read anew at each call; and only in a folder one of the session's conversations works in. It
// never starts a Neovim.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Caller,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	until,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, givesTo, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineKeep,
	machineAnswer,
} from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { machineKind, reachFolder } from "./folder.ts";
import type { Host } from "./host.ts";
import { NeovimTools } from "./own.ts";
import { readRun } from "./read-run.ts";

/** `latest`: the machines' connections as they are later on. */
export function serveTools(facet: FacetHost<PiRoamPrincipal>, host: Host, latest: () => MachineKeep | undefined): void {
	facet.serve(
		NeovimTools,
		({ session }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const runtime = self.registry(ServerRuntime);
			const agents: Caller = { kind: "agent", session };
			return {
				run: async ({ at, asked }, ctx) => {
					if (!(await worksIn(session, at, ctx)))
						throw invalid("args", "neovim: no conversation of this session works in that folder");
					checkMachine(at.machine, agents, await machineAnswer(things, session, at.machine, agents, ctx));
					const kind = await machineKind(things, session, at, ctx);
					if (kind === undefined) return { kind: "notRunning" };
					const reached = await reachFolder(
						things,
						keep.value,
						() => latest() ?? keep.value,
						session,
						at,
						kind,
						ctx,
					);
					if (reached.kind === "elsewhere") return { kind: "elsewhere" };
					if (reached.kind !== "reached") return { kind: "notRunning" };
					host.start(runtime.value.dataDir, runtime.value.home);
					const socket = await host.running(reached.folder, at.machine, await things.pi({}, ctx), reached.other);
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
