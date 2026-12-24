// Neovim on another machine than the one Pi runs on: the container plugin's, whose machine is played by Pi's daemon on
// this device with a home of its own. With NEOVIM_TEST_PODMAN=1 it is a real container, from an image with a tag of the
// test's own; that builds the image, which takes minutes the first time.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type KindName,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machine, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	type person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { NvimFinder } from "../find-nvim.ts";
import { CLOSE_DIED, CLOSE_QUIT, NEEDED, Neovim, NeovimTools, type Opened } from "../own.ts";
import { Decoder, encode } from "../ui/msgpack.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CONTAINER = fileURLToPath(new URL("../../container/", import.meta.url));
const podman = process.env.NEOVIM_TEST_PODMAN === "1";
const TAG = "localhost/pi-container-neovim-test";
const PREFIX = `pi-neovim-test-${process.pid}-`;
const PID = "return vim.fn.getpid()";

let root: string;
let work: string;
let t: TestServer;
type Person = Awaited<ReturnType<typeof person>>;
let me: Person;
let copies: string[];
let session: SessionId;
let kind: KindName;
let skip: string | undefined;

/** The container plugin's `container.ts`, for a daemon on this device. */
const played = (home: string) => `
export const create = async () => {};
export const remove = async () => {};
export const reach = () => ({
	command: async () => ["env", "HOME=${home}", "XDG_DATA_HOME=${home}/data", "SHELL=/bin/sh", ${JSON.stringify(
		"PATH=",
	)} + process.env.PATH, daemon],
});
import { piEnvDaemons } from "@earendil-works/pi-roam/v1/server";
const daemon = piEnvDaemons().for({ platform: process.platform, arch: process.arch });
`;

before(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), "neovim-other-")));
	const found = await new NvimFinder({ home: homedir(), needed: NEEDED }).find();
	if (!existsSync(CONTAINER)) skip = "no container plugin beside this one";
	else if (!podman && found.kind !== "found") skip = "no Neovim here";
	if (skip !== undefined) return;
	const plugins = [ROOT, CONTAINER].map((from) => ({ from, to: join(root, basename(from)) }));
	for (const { from, to } of plugins)
		await cp(from, to, { recursive: true, filter: (path) => !/node_modules|\/test$/.test(path) });
	const container = join(root, basename(CONTAINER), "container.ts");
	if (podman) {
		work = "/work";
		const text = await readFile(container, "utf8");
		const own = text.replace("localhost/pi-container", TAG).replace("`pi-$", `\`${PREFIX}$`);
		assert.ok(own.includes(TAG) && own.includes(PREFIX));
		await writeFile(container, own);
	} else {
		const home = join(root, "its home");
		work = join(home, "work");
		await mkdir(work, { recursive: true });
		// Its own way to a Neovim, as its home's.
		await mkdir(join(home, ".local/bin"), { recursive: true });
		if (found.kind === "found") await symlink(found.nvim.path, join(home, ".local/bin/nvim"));
		await writeFile(container, played(home));
	}
	copies = plugins.map(({ to }) => to);
	t = await testServer({ plugins: [...copies, TEST_MODEL_PROVIDER] }, context);
	me = await owner(t, context);
	const by = { kind: "person", person: me.person } as const;
	const folder = join(t.home, "project");
	await mkdir(folder);
	kind = "jl.container.container" as KindName;
	session = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const input = { folder: ids.folder(folder) };
		const project = { workspace: await things.pi({}, ctx), name: "Project", input, by };
		const { workspace } = await makeWorkspace(things, Project, project, ctx);
		const made = await makeWorkspace(things, SessionWorkspace, { workspace, name: "S", input: {}, by }, ctx);
		const { ContainerKind } = await import(join(CONTAINER, "contract.ts"));
		await makeThing(things, ContainerKind, { workspace: made.workspace, name: "Container", input: {}, by }, ctx);
		return sessionOf(made.workspace);
	}, context);
});

after(async () => {
	await t?.close(context);
	if (podman && skip === undefined) {
		const mine = ["ps", "--all", "--quiet", `--filter=name=^${PREFIX}`];
		const names = execFileSync("podman", mine, { encoding: "utf8" }).split("\n").filter(Boolean);
		if (names.length > 0) execFileSync("podman", ["rm", "--force", "--time=0", ...names]);
	} else {
		const all = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n");
		const mine = all.filter((line) => line.includes("--headless --clean") && line.includes(root));
		for (const line of mine) process.kill(Number.parseInt(line, 10));
	}
	await rm(root, { recursive: true, force: true });
});

async function open(
	folder = work,
	method: "open" | "renew" = "open",
	life?: string,
	inSession = session,
	on?: MachineId,
): Promise<Opened> {
	const { signIn } = await t.host.root(
		async (ctx) =>
			(await ctx.get(SignIns, {})).issue(
				{ person: me.person, name: me.name, provider: "test", subject: me.person, label: "test", kind: "browser" },
				ctx,
			),
		context,
	);
	const link = await t.client({ ...me, signIn }, context);
	return link.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: inSession, kind, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the machine", ctx))).rows;
		const machine = on ?? (row === undefined ? undefined : idOf(Machine, row));
		assert.ok(machine);
		const at = { machine, folder: ids.folder(folder) };
		const neovim = await ctx.get(Neovim, { session: inSession });
		if (method === "renew") return neovim.renew({ at }, ctx);
		return neovim.open(life === undefined ? { at } : { at, life }, ctx);
	}, context);
}

type Ready = Extract<Opened, { kind: "ready" }>;

async function attach(folder = work, inSession = session, on?: MachineId) {
	const answer = await open(folder, "open", undefined, inSession, on);
	assert.equal(answer.kind, "ready", JSON.stringify(answer));
	assert.equal((answer as Ready).here, false);
	const { pathname } = new URL((answer as Ready).url, "http://pi");
	// Node's own takes headers, which its types don't say.
	const ws = new (WebSocket as unknown as new (url: string, options: object) => WebSocket)(
		`ws://127.0.0.1:${t.port}${pathname}`,
		{ headers: { authorization: `Bearer ${t.token(me)}` } },
	);
	ws.binaryType = "arraybuffer";
	const closed = new Promise<number>((resolve) => ws.addEventListener("close", (event) => resolve(event.code)));
	await new Promise<void>((resolve, reject) => {
		ws.addEventListener("open", () => resolve());
		ws.addEventListener("close", () => reject(new Error("closed")));
	});
	const decoder = new Decoder();
	const waiting = new Map<number, (value: unknown) => void>();
	ws.addEventListener("message", (event) => {
		if (typeof event.data === "string") return;
		for (const message of decoder.push(new Uint8Array(event.data as ArrayBuffer)) as unknown[][])
			if (message[0] === 1) waiting.get(message[1] as number)?.(message[3] ?? message[2]);
	});
	let next = 0;
	const lua = (code: string, ...args: unknown[]): Promise<unknown> => {
		const id = next++;
		const answer = new Promise((resolve) => waiting.set(id, resolve));
		ws.send(encode([0, id, "nvim_exec_lua", [code, args]]));
		return answer;
	};
	return { ws, closed, lua };
}

/** What a command prints on that machine. */
const there = (script: string): string =>
	podman
		? execFileSync(
				"podman",
				[
					"exec",
					execFileSync("podman", ["ps", "-q", `--filter=name=^${PREFIX}`], { encoding: "utf8" }).trim(),
				].concat(["sh", "-c", script]),
				{ encoding: "utf8" },
			)
		: execFileSync("sh", ["-c", script], { encoding: "utf8" });

it("opens and saves that machine's own files, with the built-in configuration", async (test) => {
	if (skip) return test.skip(skip);
	const [a, b] = await Promise.all([attach(), attach()]);
	assert.equal(await a.lua(PID), await b.lua(PID));
	assert.equal(await a.lua("return vim.uv.cwd()"), work);
	there(`printf 'before\\n' > '${work}/note.txt'`);
	await a.lua("vim.cmd.edit('note.txt')");
	assert.deepEqual(await a.lua("return vim.api.nvim_buf_get_lines(0, 0, -1, false)"), ["before"]);
	await a.lua("vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'after' }) vim.cmd('silent write')");
	assert.equal(there(`cat '${work}/note.txt'`), "after\n");
	if (podman) assert.equal(existsSync("/work/note.txt"), false);
	assert.equal(await a.lua("return vim.api.nvim_exec2('messages', { output = true }).output"), "");
	assert.notEqual(await a.lua("return vim.fn.maparg('<leader>ff', 'n')"), "");
	a.ws.close();
	b.ws.close();
});

it("carries every byte, and much at once, both ways", async (test) => {
	if (skip) return test.skip(skip);
	const a = await attach();
	const bytes = "return (function(s) local n = {} for i = 1, #s do n[i] = s:byte(i) end return n end)(...)";
	const text = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join("");
	assert.deepEqual(
		await a.lua(bytes, text),
		Array.from({ length: 128 }, (_, i) => i),
	);
	const long = "0123456789\r\n\u0003\u0004é".repeat(200_000);
	assert.equal(await a.lua("return ...", long), long);
	a.ws.close();
});

it("keeps Neovim over a restart of the server", async (test) => {
	if (skip) return test.skip(skip);
	const a = await attach();
	const pid = await a.lua(PID);
	const { life } = (await open()) as Ready;
	await a.lua("vim.cmd.enew() vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'unsaved' })");
	t = await t.restart(context);
	assert.equal(((await open(work, "open", life)) as Ready).life, life);
	const again = await attach();
	assert.equal(await again.lua(PID), pid);
	assert.deepEqual(await again.lua("return vim.api.nvim_buf_get_lines(0, 0, -1, false)"), ["unsaved"]);
	again.ws.close();
});

it("tells whether Neovim was quit or died, and leaves no relay behind", async (test) => {
	if (skip) return test.skip(skip);
	for (const [end, code] of [
		["vim.api.nvim_input(':qa!<CR>')", CLOSE_QUIT],
		["vim.uv.kill(vim.fn.getpid(), 'sigkill')", CLOSE_DIED],
	] as const) {
		const a = await attach();
		void a.lua(end);
		assert.deepEqual([end, await a.closed], [end, code]);
	}
	const mark = podman ? "relay[.]lua" : `${root}.*relay[.]lua`;
	const left = () => there(`cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' ' ' | grep -c '${mark}' || true`).trim();
	for (let i = 0; i < 100 && left() !== "0"; i++) await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(left(), "0");
});

it("ends a Neovim that hangs, once asked to", async (test) => {
	if (skip) return test.skip(skip);
	const a = await attach();
	const pid = await a.lua(PID);
	await a.lua("vim.api.nvim_input(...)", ":lua while true do end<CR>");
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal((await open(work, "renew")).kind, "ready");
	assert.equal(await a.closed, CLOSE_DIED);
	const b = await attach();
	assert.notEqual(await b.lua(PID), pid);
	b.ws.close();
});

it("says that a folder isn't there, also when this device has one of that name", async (test) => {
	if (skip) return test.skip(skip);
	assert.deepEqual(await open(podman ? root : join(work, "none")), { kind: "gone" });
});

// Last: it makes a second container.
it("lets an agent read what :Compile came to there", async (test) => {
	if (skip) return test.skip(skip);
	const by = { kind: "person", person: me.person } as const;
	const machine = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { ContainerKind } = await import(join(CONTAINER, "contract.ts"));
		const workspace = await things.pi({}, ctx);
		const { thing } = await makeThing(things, ContainerKind, { workspace, name: "Agent's", input: {}, by }, ctx);
		return idOf(Machine, { kind, implements: Machine.name, thing });
	}, context);
	assert.ok(machine);
	const at = { machine, folder: ids.folder(work) };
	const h = await testHarness(t, { plugins: [copies[0]!], location: at }, context);
	test.after(() => h.close(context));
	const read = () =>
		h.host.root(
			async (ctx) => (await ctx.get(NeovimTools, { session: h.session })).run({ at, asked: { lines: 9 } }, ctx),
			context,
		);
	assert.deepEqual(await read(), { kind: "notRunning" });
	const a = await attach(work, h.session, machine);
	await a.lua("vim.cmd('Compile echo there; exit 3')");
	let found = await read();
	for (let i = 0; i < 100 && (found.kind !== "run" || found.run.state === "running"); i++) found = await read();
	assert.ok(found.kind === "run" && found.run.state === "failed", JSON.stringify(found));
	assert.deepEqual([found.run.output, found.run.exitCode, found.run.folder], ["there", 3, work]);
	a.ws.close();
});
