// The plugin on the server: `Neovim { session }`, which finds or starts the Neovim of a folder, and the sockets panes are
// connected with. The machine rule is a terminal's: a person needs Use of the machine, read anew at each call.

import { realpath } from "node:fs/promises";
import {
	type Admission,
	type AdmitSelf,
	allow,
	BACKGROUND_CONTEXT,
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
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineHost,
	type MachineKeep,
	machineAccess,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { serveAttach } from "./attach.ts";
import { Host } from "./host.ts";
import { messages } from "./messages.ts";
import { ATTACH_PATH, Neovim, type Opened } from "./own.ts";
import { neovimPlugin } from "./plugin.ts";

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
				// The kind is the server's own answer: a page could say anything.
				const { kind } = (await things.answerOf(
					{ workspace: session, thing: at.machine, callerKey: callerKeyOf({ kind: "server" }) },
					ctx,
				)) ?? { kind: undefined };
				if (kind === undefined) return { kind: "noUse" };
				const here = kind === ThisDevice.name;
				const opening = async () => {
					const reached = await reachMachine(things, keep.value, session, at.machine, ctx);
					if (!here && reached?.platform !== "posix") return { kind: "elsewhere" } as const;
					if (reached?.terminals === undefined) return { kind: "cantKeep" } as const;
					const folder = here
						? await realpath(at.folder).catch(() => undefined)
						: await folderOn(reached, at.folder, ctx);
					if (folder === undefined) return { kind: "gone" } as const;
					host.start(runtime.value.dataDir, runtime.value.home);
					const reach = async () => {
						const now = await (machines ?? keep).value.reach(at.machine, kind, BACKGROUND_CONTEXT);
						if (now === undefined) throw new Error("the machine can't be reached any more");
						return now;
					};
					const other = here ? undefined : { host: reached, reach };
					return host.open(folder, at.machine, reached.terminals, await things.pi({}, ctx), { ...how, other });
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

/** `folder` as `machine` spells it; undefined when it is gone. */
async function folderOn(machine: MachineHost, folder: string, ctx: Ctx): Promise<string | undefined> {
	const placed = await machine.env.canonicalPath(folder, ctx);
	if (placed.ok) return placed.value;
	if (placed.error.code === "not_found") return undefined;
	throw placed.error;
}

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
