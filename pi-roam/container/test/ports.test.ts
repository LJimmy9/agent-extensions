// A container is let in on its own, and This device's port forwards are not its to give: whoever may use only the
// container gets no word of them and changes none. Without Podman: the container is only a thing here.

import assert from "node:assert/strict";
import { cp, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { type ForwardId, ForwardsOn, type PortsId, PortsKind } from "@earendil-works/pi-roam/v1/ports";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ROOT_CONVERSATION as conversation,
	owner,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { ContainerKind } from "../contract.ts";

let root: string;
let t: TestServer;
let person: PiRoamPrincipal;
let workspace: WorkspaceId;
let session: SessionId;
let forwards: PortsId;
let container: MachineId;
let device: MachineId;

before(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), "container-ports-")));
	const copy = join(root, "container");
	const from = fileURLToPath(new URL("../", import.meta.url));
	await cp(from, copy, { recursive: true, filter: (path) => !/node_modules|\/test$/.test(path) });
	const none = "export const create = async () => {};\nexport const remove = create;\n";
	await writeFile(
		join(copy, "container.ts"),
		`${none}export const reach = () => ({ command: async () => ["false"] });\n`,
	);
	t = await testServer({ plugins: [copy] }, context);
	const me = await owner(t, context);
	person = me;
	const by = { kind: "person", person: me.person } as const;
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const made = await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "S", input: {}, by }, ctx);
		workspace = made.workspace;
		session = sessionOf(workspace);
		const thing = await makeThing(things, ContainerKind, { workspace, name: "Container", input: {}, by }, ctx);
		container = thing.thing as MachineId;
		device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
		const list = await ctx.get(ThingsList, { workspace, kind: PortsKind.name, from: "" });
		const { rows } = await until(list.list, ({ rows }) => rows.length > 0, within("the port forwards", ctx));
		const [row] = rows;
		const found = row && idOf(PortsKind, row);
		assert.ok(found);
		forwards = found;
	}, context);
});

after(async () => {
	await t?.close(context);
	await rm(root, { recursive: true, force: true });
});

const as = <T>(principal: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	t.host.root(fn, context, { principal });
const refused = (call: Promise<unknown> | undefined, what: string) =>
	assert.rejects(call ?? assert.fail(`${what}: not theirs to call`), /can't forward ports/, what);

it("lets agents reach no forward of This device through a container", async () => {
	await as({ kind: "worker", session }, async (ctx) => {
		const ports = await ctx.get(PortsKind.contract, { thing: forwards, workspace });
		await refused(ports.forwardsOn?.({ machine: container }, ctx), "list");
		await refused(ports.forwardPort?.({ machine: container, conversation, port: 5173 }, ctx), "open");
		const open = { machine: container, conversation, port: 5173, public: true };
		await refused(ports.forwardPort?.(open, ctx), "open to anyone");
		await refused(ports.closePort?.({ machine: container, port: 5173 }, ctx), "close");
	});
});

it("lets people reach none either, and This device keeps its own", async () => {
	const forward = "none" as ForwardId;
	await as(person, async (ctx) => {
		const ports = await ctx.get(PortsKind.contract, { thing: forwards, workspace });
		await refused(ports.open?.({ machine: container, port: 5173 }, ctx), "open");
		await refused(ports.setPublic?.({ machine: container, forward, public: true }, ctx), "public");
		await refused(ports.close?.({ machine: container, forward }, ctx), "close");
		const statusOf = async (machine: MachineId) => {
			const on = await ctx.get(ForwardsOn, { workspace, forwards, machine });
			return on.status.value.kind;
		};
		assert.equal(await statusOf(container), "none");
		// Signed out here, so it can't open one now, but it is asked itself.
		assert.equal(await statusOf(device), "unavailable");
	});
});
