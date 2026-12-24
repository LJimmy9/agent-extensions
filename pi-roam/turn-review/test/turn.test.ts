// Whole turns of an agent on a stand-in model, with Pi's own tools: which files a turn says it changed. One server for
// all; each case has a harness and a folder of its own.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall, ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";
import { ENTRIES_MAX, LISTED_MAX } from "../folder-look.ts";
import { TurnReview } from "../own.ts";
import { bash, brief, type Call, edit, script, write } from "./calls.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let server: TestServer;
let harness: TestHarness;
/** The folder the agent works in, and one beside it. */
let work: string;
let beside: string;
let folder: string;
/** How many turns the agent ended. */
let ended: number;

before(async () => {
	server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
});
after(() => server?.close(context));
beforeEach(async () => {
	ended = 0;
	folder = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-test-")));
	[work, beside] = [join(folder, "work"), join(folder, "beside")];
	for (const path of [work, beside]) mkdirSync(path);
	const machine = await server.host.root(
		async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
		context,
	);
	const plugins = [ROOT, builtInPlugin("tools"), builtInPlugin("environments")];
	const location = { machine: machine as never, folder: ids.folder(work) };
	harness = await testHarness(server, { plugins, location }, context);
});
afterEach(async () => {
	await harness?.close(context);
	rmSync(folder, { recursive: true, force: true });
});

/** The agent makes `calls`, one after the other, and answers. */
async function ask(...calls: readonly Call[]) {
	harness.respond([
		...calls.map(([name, args]) =>
			fauxAssistantMessage([fauxToolCall(name, args as never)], { stopReason: "toolUse" }),
		),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	await harness.ask("Go on.", context);
	assert.deepEqual(harness.errors, []);
	ended++;
}

/** The files that a turn of `calls` says it changed, once it compared them; `missed`: what it says it did not see. */
async function turnOf(...calls: readonly Call[]) {
	await ask(...calls);
	const at = { session: harness.session, conversation: conversationKey(ROOT_CONVERSATION_ID) };
	return harness.host.root(async (ctx) => {
		const review = await ctx.get(TurnReview, at);
		const turns = await until(review.turns!, (turns) => (turns[ended - 1]?.files ?? null) !== null, ctx);
		const files = await review.files!({ entry: turns.at(-1)!.entry }, ctx);
		assert.equal(turns.at(-1)!.files, files.length);
		return Object.assign(files, { missed: turns.at(-1)!.missed });
	}, context);
}

it("shows an edit, a new file and one written over, in a folder without git", async () => {
	writeFileSync(join(work, "a.txt"), "one\ntwo\n");
	writeFileSync(join(work, "b.txt"), "old\nkept\n");
	const files = await turnOf(
		edit("a.txt", "two", "2"),
		edit("a.txt", "one", "1"),
		write("b.txt", "new\nkept\n"),
		write("sub/c.txt", "first\n"),
	);
	assert.deepEqual(brief(files), [
		["a.txt", "modified", 2, 2],
		["b.txt", "modified", 1, 1],
		["sub/c.txt", "added", 1, 0],
	]);
	assert.match(files[1]!.patch, /\n-old\n\+new\n kept\n$/);
});

it("shows files outside the folder, by their whole path, also from a script", async () => {
	const [direct, nested, made] = ["direct.txt", "nested.txt", "made.txt"].map((name) => join(beside, name));
	for (const path of [direct!, nested!]) writeFileSync(path, "old\n");
	const files = await turnOf(edit(direct!, "old", "new"), script(edit(nested!, "old", "new"), write(made!, "new\n")));
	assert.deepEqual(brief(files), [
		[direct, "modified", 1, 1],
		[nested, "modified", 1, 1],
		[made, "added", 1, 0],
	]);
});

it("lists a file once in a repository, with those of the shell, the ignored and those outside", async () => {
	const git = (...args: string[]) => execFileSync("git", args, { cwd: work });
	git("init", "-q");
	for (const name of ["a.txt", "b.txt", "moved.txt"]) writeFileSync(join(work, name), `${name}\n`.repeat(5));
	writeFileSync(join(work, ".gitignore"), "ignored.txt\n");
	symlinkSync(work, join(beside, "link"));
	const files = await turnOf(
		write("a.txt", "new\n"),
		write(join(beside, "link/a.txt"), "newer\n"),
		write("moved.txt", `${"moved.txt\n".repeat(5)}more\n`),
		bash("echo shell >> b.txt; mv moved.txt here.txt"),
		write("ignored.txt", "seen\n"),
		write(join(beside, "out.txt"), "out\n"),
	);
	assert.deepEqual(brief(files), [
		["a.txt", "modified", 1, 5],
		["b.txt", "modified", 1, 0],
		["here.txt", "renamed", 1, 0],
		["ignored.txt", "added", 1, 0],
		[join(beside, "out.txt"), "added", 1, 0],
	]);
});

it("lists what the shell made, changed and deleted without git, a file edited too once and with its lines", async () => {
	for (const name of ["a.txt", "b.txt", "gone.png"]) writeFileSync(join(work, name), "one\n");
	mkdirSync(join(work, "node_modules"));
	const files = await turnOf(
		edit("a.txt", "one", "two"),
		bash("echo three >> a.txt; echo more >> b.txt; rm gone.png; mkdir art; printf 'P\\0N' > art/new.png"),
		bash("echo text > new.txt; echo x > node_modules/x.js; echo '#' > made.md"),
		edit("made.md", "#", "# Title"),
	);
	assert.deepEqual(brief(files).sort(), [
		["a.txt", "modified", 2, 1],
		["art/new.png", "added", 0, 0],
		["b.txt", "modified", 0, 0],
		["gone.png", "deleted", 0, 0],
		["made.md", "added", 1, 0],
		["new.txt", "added", 1, 0],
	]);
	const of = (path: string) => files.find((file) => file.path === path)!;
	assert.deepEqual([of("b.txt").unseen, of("new.txt").unseen], [true, undefined]);
	const { size, mtimeMs } = statSync(join(work, "art/new.png"));
	assert.equal(of("art/new.png").place?.path, join(work, "art/new.png"));
	assert.equal(of("art/new.png").place?.stamp, `${size} ${Math.floor(mtimeMs)}`);
	assert.equal(of("gone.png").place, undefined);
	assert.deepEqual(files.missed, undefined);
	// The next turn has what comes in it only.
	assert.deepEqual(brief(await turnOf(bash("echo again > new.txt"))), [["new.txt", "modified", 0, 0]]);
});

it("says which folder it did not look through, and lists what calls named there", async () => {
	mkdirSync(join(work, "many"));
	for (let at = 0; at <= ENTRIES_MAX; at++) writeFileSync(join(work, "many", `${at}`), "");
	const files = await turnOf(bash("echo x > made.txt"), write("named.txt", "x\n"));
	assert.deepEqual(brief(files), [["named.txt", "added", 1, 0]]);
	assert.deepEqual(files.missed, [{ why: "entries", folder: work, count: 0 }]);
});

it("lists the first of very many changed files, and how many there are", async () => {
	const files = await turnOf(bash(`for n in $(seq ${LISTED_MAX + 5}); do : > $n; done`));
	assert.equal(files.length, LISTED_MAX);
	assert.deepEqual(files.missed, [{ why: "many", folder: work, count: LISTED_MAX + 5 }]);
});

it("lists what the shell did in a repository whose filter is missing, as Git LFS on a machine without it", async () => {
	const git = (...args: string[]) => execFileSync("git", args, { cwd: work });
	git("init", "-q");
	writeFileSync(join(work, ".gitattributes"), "*.png filter=lfs diff=lfs merge=lfs -text\n");
	writeFileSync(join(work, "old.png"), "\0old");
	for (const [name, value] of [
		["process", "no-such-lfs filter-process"],
		["clean", "no-such-lfs clean -- %f"],
		["required", "true"],
	])
		git("config", `filter.lfs.${name}`, value!);
	const files = await turnOf(bash("printf '\\0new' > new.png; printf '\\0newer' > old.png; echo x > a.txt"));
	assert.deepEqual(brief(files), [
		["a.txt", "added", 1, 0],
		["new.png", "added", 0, 0],
		["old.png", "modified", 0, 0],
	]);
	assert.equal(files.missed, undefined);
});

it("looks through a repository with a filter that git can't be told of, and doesn't run it", async () => {
	execFileSync("git", ["init", "-q"], { cwd: work });
	const ran = join(folder, "ran");
	appendFileSync(join(work, ".git/config"), `[filter "a\xff"]\n\tclean = "touch '${ran}'; cat"\n`, "latin1");
	writeFileSync(join(work, ".gitattributes"), "*.txt filter=a\xff\n", "latin1");
	const files = await turnOf(bash("echo x > new.txt"));
	assert.deepEqual(brief(files), [["new.txt", "added", 1, 0]]);
	assert.equal(files.missed, undefined);
	assert.equal(existsSync(ran), false);
});

it("looks through a repository that git can't read", async () => {
	execFileSync("git", ["init", "-q"], { cwd: work });
	writeFileSync(join(work, ".git/index"), "broken");
	assert.deepEqual(brief(await turnOf(bash("printf '\\0' > new.png"))), [["new.png", "added", 0, 0]]);
});

it("leaves out a file that is as before the turn, and a call that failed", async () => {
	writeFileSync(join(work, "a.txt"), "one\n");
	const files = await turnOf(
		edit("a.txt", "one", "two"),
		edit("a.txt", "two", "one"),
		edit("a.txt", "not there", "x"),
		edit("none.txt", "a", "b"),
		write("gone.txt", "x\n"),
		bash("rm gone.txt"),
	);
	assert.deepEqual(brief(files), []);
	// The next turn starts from what is there then.
	assert.deepEqual(brief(await turnOf(write("a.txt", "three\n"))), [["a.txt", "modified", 1, 1]]);
});

it("counts a command that failed in a script that went well, and says which and why", async () => {
	await ask(bash("true"), script(bash("true"), bash("echo x; ls missing.txt")));
	const at = { session: harness.session, conversation: conversationKey(ROOT_CONVERSATION_ID) };
	const { turn, calls } = await harness.host.root(async (ctx) => {
		const review = await ctx.get(TurnReview, at);
		const turns = await until(review.turns!, (turns) => turns.length === ended, ctx);
		return { turn: turns[0]!, calls: await review.calls!({ entry: turns[0]!.entry }, ctx) };
	}, context);
	assert.deepEqual([turn.calls, turn.failed], [3, 1]);
	assert.deepEqual(
		calls.map(({ status, calls }) => [status, ...calls.map((one) => one.status)]),
		[["ok"], ["ok", "ok", "error"]],
	);
	assert.match(calls[1]!.calls[1]!.error, /exited with code [12]/);
});

it("keeps what a file held through a restart of the worker in the middle of the turn", async () => {
	writeFileSync(join(work, "a.txt"), "one\n");
	harness.respond([
		fauxAssistantMessage([fauxToolCall("edit", edit("a.txt", "one", "two")[1] as never)], { stopReason: "toolUse" }),
		fauxAssistantMessage([], { stopReason: "error", errorMessage: "Stopped." }),
	]);
	await harness.ask("Go on.", context);
	await harness.restart(context);
	assert.deepEqual(brief(await turnOf(edit("a.txt", "two", "three"))), [["a.txt", "modified", 1, 1]]);
	assert.match((await turnOf(edit("a.txt", "three", "four")))[0]!.patch, /-three\n\+four/);
});
