// The folder a session works in, as its machine has it, and the way there: the same for a page that opens a Neovim and an
// agent that reads from one.

import { realpath } from "node:fs/promises";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	callerKeyOf,
	type KindName,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	type KeptTerminals,
	type MachineHost,
	type MachineKeep,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import type { Other } from "./host.ts";

type Reached = {
	readonly kind: "reached";
	/** As its machine spells it. */
	readonly folder: string;
	readonly terminals: KeptTerminals;
	/** Absent for this device. */
	readonly other: Other | undefined;
};

/** Why not: a machine that can't run Neovim, one that keeps no programs, no such folder. */
type Unreached = { readonly kind: "elsewhere" | "cantKeep" | "gone" };

type ThingsRead = Parameters<typeof reachMachine>[0];

/** The kind of `at`'s machine; undefined: `session` has no such one. The server's own answer: a page could say anything. */
export async function machineKind(things: ThingsRead, session: SessionId, at: Location, ctx: Ctx<PiRoamPrincipal>) {
	const callerKey = callerKeyOf({ kind: "server" });
	return (await things.answerOf({ workspace: session, thing: at.machine, callerKey }, ctx))?.kind;
}

/**
 * Finds `at`, on a machine of `kind`, for `session`, whose access the caller has checked; `latest`: the connections as
 * they are later on.
 */
export async function reachFolder(
	things: ThingsRead,
	machines: MachineKeep,
	latest: () => MachineKeep,
	session: SessionId,
	at: Location,
	kind: KindName,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Reached | Unreached> {
	const here = kind === ThisDevice.name;
	const host = await reachMachine(things, machines, session, at.machine, ctx);
	if (!here && host?.platform !== "posix") return { kind: "elsewhere" };
	if (host?.terminals === undefined) return { kind: "cantKeep" };
	const folder = here ? await realpath(at.folder).catch(() => undefined) : await folderOn(host, at.folder, ctx);
	if (folder === undefined) return { kind: "gone" };
	const reach = async () => {
		const now = await latest().reach(at.machine, kind, BACKGROUND_CONTEXT);
		if (now === undefined) throw new Error("the machine can't be reached any more");
		return now;
	};
	return { kind: "reached", folder, terminals: host.terminals, other: here ? undefined : { host, reach } };
}

/** `folder` as `machine` spells it; undefined when it is gone. */
async function folderOn(machine: MachineHost, folder: string, ctx: Ctx): Promise<string | undefined> {
	const placed = await machine.env.canonicalPath(folder, ctx);
	if (placed.ok) return placed.value;
	if (placed.error.code === "not_found") return undefined;
	throw placed.error;
}
