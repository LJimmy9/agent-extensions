// Whole turns of an agent on a stand-in model, with Pi's own tools: which files a turn says it changed. One server for
// all; each case has a harness and a folder of its own.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

/** The files that a turn of `calls` says it changed, once it compared them; `before`: each earlier turn's count. */
async function turnOf(...calls: readonly Call[]) {
	await ask(...calls);
	const at = { session: harness.session, conversation: conversationKey(ROOT_CONVERSATION_ID) };
	return harness.host.root(async (ctx) => {
		const review = await ctx.get(TurnReview, at);
		const turns = await until(review.turns!, (turns) => (turns[ended - 1]?.files ?? null) !== null, ctx);
		const files = await review.files!({ entry: turns.at(-1)!.entry }, ctx);
		assert.equal(turns.at(-1)!.files, files.length);
		return Object.assign(files, { before: turns.slice(0, -1).map((turn) => turn.files) });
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

it("counts what the shell did to a file after an edit of it, and nothing else of the shell without git", async () => {
	writeFileSync(join(work, "a.txt"), "one\n");
	await ask(bash("echo zero >> a.txt"));
	const files = await turnOf(edit("a.txt", "one", "two"), bash("echo three >> a.txt; echo x > other.txt"));
	assert.deepEqual(brief(files), [["a.txt", "modified", 2, 1]]);
	assert.deepEqual(files.before, [null]);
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
