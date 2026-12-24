// The server with a real Neovim: one per folder whoever asks, what outlives a restart, and whom the socket lets in.
// Skipped on a machine without a Neovim that is new enough.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type NeovimToolsId, NeovimToolsKind, OUTPUT_TOOL } from "../contract.ts";
import { NvimFinder } from "../find-nvim.ts";
import {
	ATTACH_PATH,
	CLOSE_DIED,
	CLOSE_QUIT,
	CLOSE_REFUSED,
	NEEDED,
	Neovim,
	NeovimTools,
	type Opened,
} from "../own.ts";
import { keyOf } from "../running.ts";
import { Decoder, encode } from "../ui/msgpack.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let root: string;
let copy: string;
let t: TestServer;
type Person = Awaited<ReturnType<typeof person>>;
let me: Person;
let skip: string | undefined;
let sessions: { readonly one: SessionId; readonly same: SessionId; readonly other: SessionId };
let folders: { readonly one: string; readonly other: string };

before(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), 'neovim\'s "te, st"-')));
	const found = await new NvimFinder({ memory: join(root, "nvim.json"), home: homedir(), needed: NEEDED }).find();
	if (found.kind !== "found") skip = "no Neovim here";
	if (skip !== undefined) return;
	copy = join(root, basename(ROOT));
	await cp(ROOT, copy, { recursive: true, filter: (path) => !/node_modules|\/test$/.test(path) });
	t = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, context);
	me = await owner(t, context);
	folders = { one: join(t.home, `it's "one", two`), other: join(t.home, "other") };
	const make = async (folder: string, count: number): Promise<SessionId[]> => {
		await mkdir(folder);
		return t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const by = { kind: "person", person: me.person } as const;
			const pi = await things.pi({}, ctx);
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Project", input: { folder: ids.folder(folder) }, by },
				ctx,
			);
			const made: WorkspaceId[] = [];
			for (let i = 0; i < count; i++)
				made.push(
					(await makeWorkspace(things, SessionWorkspace, { workspace, name: "S", input: {}, by }, ctx)).workspace,
				);
			return made.map(sessionOf);
		}, context);
	};
	const [one, same] = (await make(folders.one, 2)) as [SessionId, SessionId];
	const [other] = (await make(folders.other, 1)) as [SessionId];
	sessions = { one, same, other };
});

after(async () => {
	await t?.close(context);
	// The Neovims outlive every server, as they should: these end here.
	for (const pid of pids()) process.kill(pid);
	await rm(root, { recursive: true, force: true });
});

/** The Neovims started from this test's copy of the plugin. */
function pids(): number[] {
	const all = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n");
	const mine = all.filter((line) => line.includes("--headless --clean") && line.includes(basename(root)));
	return mine.map((line) => Number.parseInt(line, 10));
}

async function open(
	session: SessionId,
	folder: string,
	as = me,
	method: "open" | "renew" = "open",
	life?: string,
): Promise<Opened> {
	// Signed in as a browser is: the socket's address is made for one sign-in.
	const { signIn } = await t.host.root(async (ctx) => {
		const { person, name } = as;
		return (await ctx.get(SignIns, {})).issue(
			{ person, name, provider: "test", subject: person, label: "test", kind: "browser" },
			ctx,
		);
	}, context);
	const link = await t.client({ ...as, signIn }, context);
	return link.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: ThisDevice.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the device", ctx))).rows;
		const machine = row === undefined ? undefined : idOf(ThisDevice, row);
		assert.ok(machine);
		const neovim = await ctx.get(Neovim, { session });
		const at = { machine, folder: ids.folder(folder) };
		return method === "renew"
			? neovim.renew({ at }, ctx)
			: neovim.open(life === undefined ? { at } : { at, life }, ctx);
	}, context);
}

/** A socket to `url`, asked with `params` first; the answers' values, and how it closed. */
function socket(url: string, headers: Record<string, string> = {}) {
	// Node's own takes headers, which its types don't say.
	const ws = new (WebSocket as unknown as new (url: string, options: object) => WebSocket)(
		new URL(url, `ws://127.0.0.1:${t.port}`).href,
		{ headers },
	);
	ws.binaryType = "arraybuffer";
	const closed = new Promise<number>((resolve) => ws.addEventListener("close", (event) => resolve(event.code)));
	const opened = new Promise<void>((resolve, reject) => {
		ws.addEventListener("open", () => resolve());
		ws.addEventListener("close", () => reject(new Error("closed")));
	});
	opened.catch(() => {});
	const decoder = new Decoder();
	const waiting = new Map<number, (value: unknown) => void>();
	ws.addEventListener("message", (event) => {
		if (typeof event.data === "string") return;
		for (const message of decoder.push(new Uint8Array(event.data as ArrayBuffer)) as unknown[][])
			if (message[0] === 1) waiting.get(message[1] as number)?.(message[3] ?? message[2]);
	});
	let next = 0;
	const lua = async (code: string, ...args: unknown[]): Promise<unknown> => {
		await opened;
		const id = next++;
		const answer = new Promise((resolve) => waiting.set(id, resolve));
		ws.send(encode([0, id, "nvim_exec_lua", [code, args]]));
		return answer;
	};
	return { ws, closed, lua };
}

async function attach(session: SessionId, folder: string) {
	const answer = await open(session, folder);
	assert.equal(answer.kind, "ready", JSON.stringify(answer));
	// The path only: a test server knows its own tokens, not the address's single-use one.
	const { pathname } = new URL((answer as Extract<Opened, { kind: "ready" }>).url, "http://pi");
	return socket(pathname, { authorization: `Bearer ${t.token(me)}` });
}

const PID = "return vim.fn.getpid()";

it("runs one Neovim per folder, in it, also when several ask at once", async (test) => {
	if (skip) return test.skip(skip);
	const [a, b, c] = await Promise.all([
		attach(sessions.one, folders.one),
		attach(sessions.same, folders.one),
		attach(sessions.other, folders.other),
	]);
	const [one, same, other] = await Promise.all([a.lua(PID), b.lua(PID), c.lua(PID)]);
	assert.equal(one, same);
	assert.notEqual(one, other);
	assert.equal(await a.lua("return vim.uv.cwd()"), folders.one);
	assert.deepEqual(await a.lua("return vim.api.nvim_exec2('messages', { output = true }).output"), "");
	for (const each of [a, b, c]) each.ws.close();
});

it("keeps Neovim over a restart of the server, and lets it be told by a new one", async (test) => {
	if (skip) return test.skip(skip);
	const a = await attach(sessions.one, folders.one);
	const pid = await a.lua(PID);
	await a.lua("vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'unsaved' })");
	t = await t.restart(context);
	const again = await attach(sessions.one, folders.one);
	assert.equal(await again.lua(PID), pid);
	assert.deepEqual(await again.lua("return vim.api.nvim_buf_get_lines(0, 0, -1, false)"), ["unsaved"]);
	again.ws.close();
});

it("starts anew over a crash's socket, and tells every page of an end", async (test) => {
	if (skip) return test.skip(skip);
	const a = await attach(sessions.one, folders.one);
	const b = await attach(sessions.same, folders.one);
	const pid = (await a.lua(PID)) as number;
	process.kill(pid, "SIGKILL");
	assert.deepEqual(await Promise.all([a.closed, b.closed]), [CLOSE_DIED, CLOSE_DIED]);
	const c = await attach(sessions.one, folders.one);
	assert.notEqual(await c.lua(PID), pid);
	c.ws.close();
});

it("tells every page whether Neovim was quit or died", async (test) => {
	if (skip) return test.skip(skip);
	for (const [end, code] of [
		["vim.api.nvim_input(':q!<CR>')", CLOSE_QUIT],
		["vim.api.nvim_input(':cq<CR>')", CLOSE_QUIT],
		["vim.uv.kill(vim.fn.getpid(), 'sigterm')", CLOSE_DIED],
		// The last one left no sign of having been quit for this one.
		["vim.uv.kill(vim.fn.getpid(), 'sigkill')", CLOSE_DIED],
		["vim.api.nvim_input('ZQ')", CLOSE_QUIT],
	] as const) {
		const a = await attach(sessions.one, folders.one);
		const b = await attach(sessions.same, folders.one);
		await b.lua(PID);
		void a.lua(end);
		assert.deepEqual([end, await a.closed, await b.closed], [end, code, code]);
	}
});

it("tells one Neovim's life from the next", async (test) => {
	if (skip) return test.skip(skip);
	const lifeOf = async () => {
		const answer = await open(sessions.one, folders.one);
		assert.equal(answer.kind, "ready");
		return (answer as Extract<Opened, { kind: "ready" }>).life;
	};
	const a = await attach(sessions.one, folders.one);
	const life = await lifeOf();
	assert.equal(await lifeOf(), life);
	assert.equal((await open(sessions.same, folders.one, me, "open", life)).kind, "ready");
	void a.lua("vim.uv.kill(vim.fn.getpid(), 'sigkill')");
	await a.closed;
	// Whoever lost that one starts no other by asking for it.
	const over = { kind: "over", quit: false };
	assert.deepEqual(await open(sessions.same, folders.one, me, "open", life), over);
	assert.notEqual(await lifeOf(), life);
	assert.deepEqual(await open(sessions.same, folders.one, me, "open", life), over);
});

for (const [how, hang] of [
	["loops", "while true do end"],
	["waits", "vim.wait(1e8, function() end)"],
] as const)
	it(`ends a Neovim that ${how}, once however many ask, and keeps its unsaved text`, async (test) => {
		if (skip) return test.skip(skip);
		const a = await attach(sessions.one, folders.one);
		const b = await attach(sessions.same, folders.one);
		const pid = (await a.lua(PID)) as number;
		const text = `unsaved while it ${how}`;
		await a.lua("vim.cmd.edit('kept.txt') vim.api.nvim_buf_set_lines(0, 0, -1, false, { ... })", text);
		await a.lua("vim.api.nvim_exec_autocmds('TextChanged', {})");
		await new Promise((resolve) => setTimeout(resolve, 700));
		// Typed, as the user does it: a call from the page would run elsewhere in Neovim.
		await a.lua("vim.api.nvim_input(...)", `:lua ${hang}<CR>`);
		await new Promise((resolve) => setTimeout(resolve, 50));
		const answers = await Promise.all([
			open(sessions.one, folders.one, me, "renew"),
			open(sessions.same, folders.one, me, "renew"),
		]);
		assert.deepEqual(
			answers.map(({ kind }) => kind),
			["ready", "ready"],
		);
		// Neither closes its pane: nobody quit it.
		assert.deepEqual(await Promise.all([a.closed, b.closed]), [CLOSE_DIED, CLOSE_DIED]);
		assert.throws(() => process.kill(pid, 0));
		const c = await attach(sessions.one, folders.one);
		const next = await c.lua(PID);
		assert.notEqual(next, pid);
		// One that answers is left alone.
		assert.equal((await open(sessions.same, folders.one, me, "renew")).kind, "ready");
		assert.equal(await c.lua(PID), next);
		await c.lua("vim.cmd.Rescued()");
		assert.deepEqual(await c.lua("return vim.api.nvim_buf_get_lines(vim.fn.bufnr('kept.txt'), 0, -1, false)"), [
			text,
		]);
		await c.lua("vim.cmd('silent %bwipeout!')");
		c.ws.close();
	});

it("refuses people without Use, at the call and at the socket itself", async (test) => {
	if (skip) return test.skip(skip);
	const a = await attach(sessions.one, folders.one);
	const reader = await person(
		t,
		{ name: "Rae", in: [sessions.one as unknown as WorkspaceId], role: "viewer" },
		context,
	);
	const stranger = await person(t, { name: "Sam" }, context);
	const answer = await open(sessions.one, folders.one, reader).catch(() => ({ kind: "refused" }));
	assert.notEqual(answer.kind, "ready");
	await assert.rejects(open(sessions.one, folders.one, stranger));
	assert.deepEqual(await open(sessions.one, folders.one, reader, "renew").catch(() => ({ kind: "noUse" })), {
		kind: "noUse",
	});
	await assert.rejects(open(sessions.one, folders.one, stranger, "renew"));
	const path = `${ATTACH_PATH}/${sessions.one}/${keyOf(folders.one)}`;
	const as = (who: typeof reader) => socket(path, { authorization: `Bearer ${t.token(who)}` });
	assert.equal(await as(reader).closed, CLOSE_REFUSED);
	assert.equal(await as(stranger).closed, CLOSE_REFUSED);
	assert.equal(await socket(path).closed, 1006);
	// The same way in, for one who may.
	const mine = as(me);
	assert.equal(await mine.lua(PID), await a.lua(PID));
	for (const each of [a, mine]) each.ws.close();
});

it("throws a person out as soon as their Use is taken away", async (test) => {
	if (skip) return test.skip(skip);
	const guest = await person(t, { name: "Eve", in: [sessions.one as unknown as WorkspaceId], role: "admin" }, context);
	const path = `${ATTACH_PATH}/${sessions.one}/${keyOf(folders.one)}`;
	const answer = await open(sessions.one, folders.one, guest);
	assert.equal(answer.kind, "ready", JSON.stringify(answer));
	const page = socket(path, { authorization: `Bearer ${t.token(guest)}` });
	await page.lua(PID);
	const link = await t.client(me, context);
	await link.root(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: sessions.one }), "share");
		assert.ok(share);
		await share.setRole({ party: { kind: "person", person: guest.person }, role: "viewer" }, ctx);
	}, context);
	assert.equal(await page.closed, CLOSE_REFUSED);
});

/** The machine every session here works on. */
const machineOf = (session: SessionId) =>
	t.host.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: ThisDevice.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the device", ctx))).rows;
		return idOf(ThisDevice, row!)!;
	}, context);

/** What the tool answers an agent of `h`, or its refusal's text. */
// biome-ignore lint/suspicious/noExplicitAny: what a script's text holds.
async function output(h: TestHarness, args: object = {}): Promise<any> {
	const code = `return JSON.stringify(await tools.${OUTPUT_TOOL}(${JSON.stringify(args)}));`;
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Read.")]),
	]);
	await h.ask("Look at the compile errors.", context);
	const { text } = h.results().at(-1)!;
	const [line] = text.split("\n").filter((each) => each.startsWith("{"));
	return line === undefined ? text : JSON.parse(line);
}

/** What a reader must leave as it is. */
const EDITOR = `
	local list = vim.fn.getqflist({ nr = '$', idx = 0, id = 0, changedtick = 0, winid = 0 })
	return vim.json.encode({ vim.api.nvim_list_wins(), vim.api.nvim_get_current_win(), vim.api.nvim_win_get_cursor(0),
		vim.fn.winsaveview(), #vim.api.nvim_list_bufs(), list, vim.fn.getreg(':'), vim.v.errmsg })`;

const waitFor = async (what: string, done: () => Promise<boolean>) => {
	for (let i = 0; i < 200; i++) {
		if (await done()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`never: ${what}`);
};

it("lets an agent read what :Compile came to in its folder, and nothing more", async (test) => {
	if (skip) return test.skip(skip);
	const folder = join(t.home, "built");
	await mkdir(folder);
	const machine = await machineOf(sessions.one);
	const at = { machine, folder: ids.folder(folder) };
	const h = await testHarness(t, { plugins: [copy], location: at }, context);
	test.after(() => h.close(context));

	const running = pids().length;
	assert.deepEqual(await output(h).then(({ state, why }) => [state, /No Neovim runs/.test(why)]), [
		"unavailable",
		true,
	]);
	assert.equal(pids().length, running, "a read starts no Neovim");

	const page = await attach(h.session, folder);
	const { state, why } = await output(h);
	assert.deepEqual([state, /No :Compile ran/.test(why)], ["none", true]);
	const compile = (command: string) =>
		page.lua("vim.cmd.edit(vim.fn.getcwd() .. '/notes.txt') vim.cmd('Compile ' .. ...)", command);
	const now = () => page.lua("return (require('pi.compile').status())");

	// During a run: what there is so far.
	await writeFile(join(folder, "a.c"), "int main() { return x; }\n");
	await compile("echo one; sleep 60");
	await waitFor("its first line", async () => (await output(h)).output?.includes("one"));
	const during = await output(h);
	assert.equal(during.state, "running");
	assert.equal(during.exitCode, undefined);
	await page.lua("vim.cmd('CompileStop')");
	await waitFor("stopped", async () => !String(await now()).startsWith("running"));
	assert.equal((await output(h)).state, "stopped");

	// A failure, with colours.
	await page.lua("vim.cmd('silent! only')");
	await compile("printf '\\033[31mstart\\033[0m\\na.c:1:21: error: x undeclared\\n'; exit 2");
	await waitFor("the end", async () => !String(await now()).startsWith("running"));
	const before = await page.lua(EDITOR);
	const failed = await output(h);
	assert.equal(await page.lua(EDITOR), before);
	assert.deepEqual(
		[failed.state, failed.exitCode, failed.errors, failed.folder, failed.command.startsWith("printf")],
		["failed", 2, 1, folder, true],
	);
	assert.deepEqual(failed.places, [
		{ file: failed.places[0].file, line: 1, column: 21, type: "error", text: "x undeclared" },
	]);
	assert.match(failed.places[0].file, /a\.c$/);
	assert.equal(failed.output, "start\na.c:1:21: error: x undeclared");
	assert.ok(Math.abs(Date.parse(failed.startedAt) - Date.now()) < 60_000);

	// In a folder below, after :cd: the Neovim is still the session's, and the answer says where it ran.
	await mkdir(join(folder, "below"));
	await writeFile(join(folder, "below", "b.c"), "int b = y;\n");
	await page.lua(
		"vim.cmd('silent! only') vim.cmd.cd('below') vim.cmd('Compile ' .. ...)",
		"echo 'b.c:1:9: error: y'; exit 1",
	);
	await waitFor("the end", async () => !String(await now()).startsWith("running"));
	const below = await output(h);
	assert.deepEqual([below.state, below.folder, below.output], ["failed", join(folder, "below"), "b.c:1:9: error: y"]);
	assert.deepEqual(below.places, [{ file: "b.c", line: 1, column: 9, type: "error", text: "y" }]);
	await page.lua("vim.cmd.cd('..')");

	// Much output: the end by default, earlier parts on request, and what was dropped is said.
	await compile("seq 1 30000");
	await waitFor("the end", async () => !String(await now()).startsWith("running"));
	const tail = await output(h, { lines: 3 });
	assert.deepEqual([tail.state, tail.output, tail.to], ["ok", "29998\n29999\n30000", tail.linesTotal]);
	assert.ok(tail.firstKept > 1);
	const part = await output(h, { from: 25_000, lines: 2 });
	assert.deepEqual([part.output, part.from, part.to], ["25000\n25001", 25_000, 25_001]);
	const gone = await output(h, { from: 1, lines: 1 });
	assert.equal(gone.from, gone.firstKept);

	// Another folder, another session, a person: refused.
	const other = { at: { machine, folder: ids.folder(folders.one) }, asked: { lines: 1 } };
	const read = (host: typeof h.host, session: SessionId, args: typeof other) =>
		host.root(async (ctx) => (await ctx.get(NeovimTools, { session })).run(args, ctx), context);
	await assert.rejects(read(h.host, h.session, other), /no conversation of this session works in that folder/);
	await assert.rejects(read(h.host, sessions.one, other), /neovim|forbidden/);
	const link = await t.client(me, context);
	await assert.rejects(
		link.root(
			async (ctx) => (await ctx.get(NeovimTools, { session: h.session })).run({ ...other, at }, ctx),
			context,
		),
		/own agents only|forbidden/,
	);

	// Neovim answers nobody while it waits for the rest of a command, or hangs: the read gives up, and changes nothing.
	const late = async () => {
		const start = Date.now();
		assert.match(String(await output(h)), /did not answer within 3 seconds, because it waits for a key/);
		assert.ok(Date.now() - start < 8000);
	};
	await page.lua("vim.api.nvim_input('f')");
	await late();
	page.ws.send(encode([2, "nvim_input", ["<Esc>"]])); // the one call it still takes
	assert.equal((await output(h)).state, "ok");
	void page.lua("vim.uv.sleep(4500)");
	await late();
	await page.lua("return 1");
	assert.equal((await output(h)).state, "ok");

	// One that an earlier version of the plugin started.
	await page.lua("package.loaded['pi.compile'] = nil");
	assert.match((await output(h)).why, /started before the plugin had :Compile/);
	page.ws.close();
});

it("refuses an agent whose session may not work on the machine", async (test) => {
	if (skip) return test.skip(skip);
	const folder = join(t.home, "kept-away");
	await mkdir(folder);
	const at = { machine: await machineOf(sessions.one), folder: ids.folder(folder) };
	const h = await testHarness(t, { plugins: [copy], location: at }, context);
	test.after(() => h.close(context));
	const link = await t.client(me, context);
	await link.root(async (ctx) => {
		const hide = withTicks(await ctx.get(Workspace, { workspace: h.workspace }), "hide");
		assert.ok(hide);
		await hide.hideThing({ thing: at.machine, shown: false }, ctx);
	}, context);
	const read = () =>
		h.host.root(
			async (ctx) => (await ctx.get(NeovimTools, { session: h.session })).run({ at, asked: { lines: 1 } }, ctx),
			context,
		);
	await assert.rejects(read(), /is not available to the caller here/);
	assert.equal(typeof (await output(h)), "string");
});

it("gives no tool where its switch is off", async (test) => {
	if (skip) return test.skip(skip);
	const h = await testHarness(t, { plugins: [copy] }, context);
	test.after(() => h.close(context));
	assert.match((await output(h)).why, /works in no folder/);
	const link = await t.client(me, context);
	await link.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: h.session, kind: NeovimToolsKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, within("the tools", ctx));
		const { from, thing: id } = rows[0]!;
		const at = { workspace: from ?? h.workspace, thing: id as NeovimToolsId };
		const tools = withTicks(await ctx.get(NeovimToolsKind.contract, at), "edit");
		assert.ok(tools);
		await tools.switchTool({ tool: "output", on: false }, ctx);
	}, context);
	await waitFor("the switch", async () => /not a function|unknown|no tool/i.test(String(await output(h))));
});
