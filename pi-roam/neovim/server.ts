// The plugin on the server: `Neovim { session }`, which finds or starts the Neovim of a folder, and the sockets panes are
// connected with. The machine rule is a terminal's: a person needs Use of the machine, read anew at each call. And
// `NeovimTools { session }` (`tools-object.ts`), by which the session's agents read what a `:Compile` came to.

import { realpath } from "node:fs/promises";
import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	callerKeyOf,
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
	machineAccess,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { serveAttach } from "./attach.ts";
import { NEOVIM_SWITCHES, NeovimToolsKind } from "./contract.ts";
import { Host } from "./host.ts";
import { messages } from "./messages.ts";
import { ATTACH_PATH, Neovim, type Opened } from "./own.ts";
import { neovimPlugin } from "./plugin.ts";
import { serveTools } from "./tools-object.ts";

/** The agents' tools' switches, a value per thing. */
const NeovimSwitches = neovimPlugin.thingValue(NeovimToolsKind, "switches", switchesValue(NEOVIM_SWITCHES));

export default defineFacet((facet) => {
	const host = new Host();
	contribute(facet, neovimPlugin.id("host"), (self) => {
		const { dataDir, home } = self.registry(ServerRuntime).value;
		host.start(dataDir, home);
	});
	serveAttach(facet, host);
	serveToolSwitches(facet, NeovimToolsKind, NEOVIM_SWITCHES, NeovimSwitches);
	serveTools(facet, host);
	facet.serve(
		Neovim,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const signIns = self.get(SignIns, {});
			const keep = self.registry(MachineConnections);
			const runtime = self.registry(ServerRuntime);
			const reach = async (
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
				// The kind is the server's own answer: a page could say anything.
				const { kind } = (await things.answerOf(
					{ workspace: session, thing: at.machine, callerKey: callerKeyOf({ kind: "server" }) },
					ctx,
				)) ?? { kind: undefined };
				if (kind !== ThisDevice.name) return { kind: "elsewhere" };
				const reached = await reachMachine(things, keep.value, session, at.machine, ctx);
				if (reached?.terminals === undefined) return { kind: "cantKeep" };
				const folder = await realpath(at.folder).catch(() => undefined);
				if (folder === undefined) return { kind: "gone" };
				host.start(runtime.value.dataDir, runtime.value.home);
				const opened = await host.open(folder, at.machine, reached.terminals, await things.pi({}, ctx), how);
				if (opened.kind === "failed") return { kind: "failed", detail: opened.detail };
				if (opened.kind !== "ready") return opened;
				const path = `${ATTACH_PATH}/${session}/${opened.key}`;
				const { url } = await signIns.urlToken({ signIn: signedIn.signIn, path }, ctx);
				return { kind: "ready", url, life: opened.life };
			};
			return {
				open: ({ at, life }, ctx) => reach(at, { life }, ctx),
				renew: ({ at }, ctx) => reach(at, { renew: true }, ctx),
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
