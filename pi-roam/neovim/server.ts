// The plugin on the server: `Neovim { session }`, which finds or starts the Neovim of a folder, and the sockets panes are
// connected with. The machine rule is a terminal's: a person needs Use of the machine, read anew at each call. And
// `NeovimTools { session }` (`tools-object.ts`), by which the session's agents read what a `:Compile` came to.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	contribute,
	defineFacet,
	deny,
	forbidden,
	type PiRoamPrincipal,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { type Location, switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineKeep,
	machineAccess,
	machineAnswer,
} from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { serveAttach } from "./attach.ts";
import { NEOVIM_SWITCHES, NeovimToolsKind } from "./contract.ts";
import { machineKind, reachFolder } from "./folder.ts";
import { Host } from "./host.ts";
import { messages } from "./messages.ts";
import { ATTACH_PATH, Neovim, type Opened } from "./own.ts";
import { neovimPlugin } from "./plugin.ts";
import { serveTools } from "./tools-object.ts";

/** The agents' tools' switches, a value per thing. */
const NeovimSwitches = neovimPlugin.thingValue(NeovimToolsKind, "switches", switchesValue(NEOVIM_SWITCHES));

export default defineFacet((facet) => {
	const host = new Host();
	/** Read here for what goes on once the page that opened a Neovim is gone. */
	let machines: { readonly value: MachineKeep } | undefined;
	contribute(facet, neovimPlugin.id("host"), (self) => {
		machines = self.registry(MachineConnections);
		const { dataDir, home } = self.registry(ServerRuntime).value;
		host.start(dataDir, home);
	});
	serveAttach(facet, host);
	serveToolSwitches(facet, NeovimToolsKind, NEOVIM_SWITCHES, NeovimSwitches);
	serveTools(facet, host, () => machines?.value);
	facet.serve(
		Neovim,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const signIns = self.get(SignIns, {});
			const keep = self.registry(MachineConnections);
			const runtime = self.registry(ServerRuntime);
			const openAt = async (
				at: Location,
				how: { readonly renew?: boolean; readonly life?: string | undefined },
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<Opened> => {
				// The calling sign-in, not the object's principal: one object serves every sign-in of the person.
				const signedIn = ctx.principal;
				if (caller.kind !== "person" || signedIn?.kind !== "person" || signedIn.signIn === undefined)
					throw forbidden("neovim: opening needs a signed-in person", {
						message: messages.message("noSignIn"),
					});
				const answer = await machineAnswer(things, session, at.machine, caller, ctx);
				if (machineAccess(caller, answer) !== "use") return { kind: "noUse" };
				const kind = await machineKind(things, session, at, ctx);
				if (kind === undefined) return { kind: "noUse" };
				const here = kind === ThisDevice.name;
				const opening = async () => {
					const reached = await reachFolder(
						things,
						keep.value,
						() => (machines ?? keep).value,
						session,
						at,
						kind,
						ctx,
					);
					if (reached.kind !== "reached") return { kind: reached.kind };
					const { folder, terminals, other } = reached;
					host.start(runtime.value.dataDir, runtime.value.home);
					return host.open(folder, at.machine, terminals, await things.pi({}, ctx), { ...how, other });
				};
				const opened = await opening().catch((error: unknown) => {
					// A page that lost its Neovim waits for the machine; who asks for one first is told what is wrong with it.
					if (here || how.life !== undefined) throw error;
					return { kind: "failed", detail: error instanceof Error ? error.message : String(error) } as const;
				});
				if (opened.kind === "failed") return { kind: "failed", detail: opened.detail };
				if (opened.kind !== "ready") return opened;
				const path = `${ATTACH_PATH}/${session}/${opened.key}`;
				const { url } = await signIns.urlToken({ signIn: signedIn.signIn, path }, ctx);
				return { kind: "ready", url, life: opened.life, here };
			};
			return {
				open: ({ at, life }, ctx) => openAt(at, { life }, ctx),
				renew: ({ at }, ctx) => openAt(at, { renew: true }, ctx),
			};
		},
		{ admit: admitPresent },
	);
});

const NOT_HERE: Admission<never> = deny("neovim: not present in this session", messages.message("notPresent"));
const PRESENT: Admission<Record<string, never>> = allow({});

/** Lets in whoever is present in the session. */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
