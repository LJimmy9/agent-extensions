// A session's subagents on a stand-in model, with Pi's own tools: which answer of the main agent has their files. One
// server for all; each case has a harness and folders of its own.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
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
import {
	type ConversationId,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { TurnReview } from "../own.ts";
import { bash, brief, type Call, edit, script, write } from "./calls.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let server: TestServer;
let harness: TestHarness;
/** The folder the main agent works in, and one beside it. */
let work: string;
let beside: string;
let folder: string;
/** Where the plugin keeps what git reads, of this case alone. */
let states: string;
const TMPDIR = process.env.TMPDIR;

/** What each agent does next, one after the other: calls, answers, and waits in between. */
type Step = Call | "answer" | Promise<void>;
let steps: Record<string, Step[]>;

before(async () => {
	server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
});
after(() => server?.close(context));
beforeEach(async () => {
	folder = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-test-")));
	[work, beside, states] = [join(folder, "work"), join(folder, "beside"), join(folder, "states")];
	for (const path of [work, beside, states]) mkdirSync(path);
	const machine = await server.host.root(
		async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
		context,
	);
	const plugins = [ROOT, builtInPlugin("tools"), builtInPlugin("environments"), builtInPlugin("subagents")];
	const location = { machine: machine as never, folder: ids.folder(work) };
	harness = await testHarness(server, { plugins, location, settings: "agent thing" }, context);
	process.env.TMPDIR = states;
	steps = {};
	harness.respond(Array.from({ length: 100 }, () => respond));
});
afterEach(async () => {
	await harness?.close(context);
	if (TMPDIR === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = TMPDIR;
	rmSync(folder, { recursive: true, force: true });
});

/** The next of the steps of the agent that asks, told by its task: `do <name>`. */
async function respond(
	{ messages }: { readonly messages: readonly { readonly role: string }[] },
	options: { readonly signal?: AbortSignal } | undefined,
) {
	const task = JSON.stringify(messages.find(({ role }) => role === "user"));
	const mine = steps[/do (\w+)/.exec(task)?.[1] ?? "main"] ?? [];
	for (;;) {
		const step = mine[0] ?? "answer";
		if (step instanceof Promise) {
			// A worker that stops gives up its request: the next one asks again.
			const stopped = Promise.withResolvers<void>();
			options?.signal?.addEventListener("abort", () => stopped.reject(new Error("Stopped.")));
			await Promise.race([step, stopped.promise]);
		}
		if (mine[0] === step) mine.shift();
		if (step === "answer") return fauxAssistantMessage([fauxText("Done.")]);
		if (step instanceof Promise) continue;
		return fauxAssistantMessage([fauxToolCall(step[0], step[1] as never)], { stopReason: "toolUse" });
	}
}

/** The call, in a script, that starts subagent `name`. */
const spawn = (name: string, more: Record<string, unknown> = {}): Call => [
	"pi__subagents__tools__spawn",
	{ name, task: `do ${name}`, ...more },
];

/** Several of them at once, in one script that waits for all. */
const together = (...calls: readonly Call[]): Call => {
	const all = calls.map(([name, args]) => `tools.${name}(${JSON.stringify(args)})`);
	return ["codemode", { code: `await Promise.all([${all.join(", ")}]);` }];
};

/** A wait and its end. */
function gate(): { readonly passed: Promise<void>; readonly open: () => void } {
	const { promise, resolve } = Promise.withResolvers<void>();
	return { passed: promise, open: resolve };
}

/** The files of the turn numbered `number` (from 1) of `conversation`, once it compared them, and its calls. */
async function turnOf(number: number, conversation: ConversationId = ROOT_CONVERSATION_ID) {
	const at = { session: harness.session, conversation: conversationKey(conversation) };
	return harness.host.root(async (ctx) => {
		const review = await ctx.get(TurnReview, at);
		const turns = await until(review.turns!, (turns) => (turns[number - 1]?.files ?? null) !== null, ctx);
		const turn = turns[number - 1]!;
		const files = await review.files!({ entry: turn.entry }, ctx);
		assert.equal(new Set(files.map(({ path }) => path)).size, files.length);
		assert.deepEqual([turn.files, turn.added], [files.length, files.reduce((sum, { added }) => sum + added, 0)]);
		assert.deepEqual(harness.errors, []);
		return { files, brief: brief(files), calls: turn.calls };
	}, context);
}

/** The subagents' conversations, in the order they were started. */
async function subagents(): Promise<ConversationId[]> {
	const { durable } = await harness.harness(context);
	const query = { ownerConversationId: ROOT_CONVERSATION_ID, order: "ascending" as const };
	return durable.commit(async (tx) => (await tx.scanConversations(query, 10)).items.map(({ id }) => id), context);
}

/** Waits until `done`. */
async function when(done: () => boolean): Promise<void> {
	while (!done()) await new Promise((resolve) => setTimeout(resolve, 5));
}

function git(cwd: string, ...args: string[]): void {
	execFileSync("git", args, { cwd, stdio: "ignore" });
}
const read = (name: string) => readFileSync(join(work, name), "utf8");

for (const repository of [false, true])
	it(`shows a subagent's files under the answer to its report, ${repository ? "in git" : "without git"}`, async () => {
		if (repository) git(work, "init", "-q");
		writeFileSync(join(work, "a.txt"), "one\n");
		const spawned = gate();
		steps = {
			main: [script(spawn("a")), "answer", "answer"],
			a: [spawned.passed, edit("a.txt", "one", "two"), write("b.txt", "new\n"), bash("echo x > shell.txt")],
		};
		await harness.ask("Go on.", context);
		spawned.open();
		// The main agent answers the report without a call of its own.
		const files = [
			["a.txt", "modified", 1, 1],
			["b.txt", "added", 1, 0],
			...(repository ? [["shell.txt", "added", 1, 0]] : []),
		];
		const turn = await turnOf(2);
		assert.deepEqual([turn.brief, turn.calls], [files, 0]);
		// The subagent's own tab has them too.
		const own = await turnOf(1, (await subagents())[0]);
		assert.deepEqual([own.brief, own.calls], [files, 3]);
		// All was idle: the next turn starts at its first call.
		writeFileSync(join(work, "mine.txt"), "by hand\n");
		steps = { main: [write("c.txt", "c\n")] };
		await harness.ask("Go on.", context);
		assert.deepEqual((await turnOf(3)).brief, [["c.txt", "added", 1, 0]]);
		await when(() => readdirSync(states).length === 0);
	});

for (const repository of [false, true])
	it(`has a file two subagents changed once, waited for, ${repository ? "in git" : "without git"}`, async () => {
		if (repository) git(work, "init", "-q");
		writeFileSync(join(work, "a.txt"), "one\ntwo\nthree\n");
		const [first, second] = [gate(), gate()];
		steps = {
			main: [together(spawn("a", { once: true }), spawn("b", { wait: true })), "answer"],
			a: [edit("a.txt", "one", "1"), second.passed, edit("a.txt", "1", "I")],
			b: [first.passed, edit("a.txt", "three", "3"), write("b.txt", "b\n")],
		};
		const asked = harness.ask("Go on.", context);
		await when(() => read("a.txt") === "1\ntwo\nthree\n");
		first.open();
		await when(() => existsSync(join(work, "b.txt")));
		second.open();
		await asked;
		const { files, ...turn } = await turnOf(1);
		assert.deepEqual(turn.brief, [
			["a.txt", "modified", 2, 2],
			["b.txt", "added", 1, 0],
		]);
		assert.match(files[0]!.patch, /-one\n\+I\n two\n-three\n\+3\n$/);
	});

for (const repository of [false, true])
	it(`splits what a subagent does while the main agent answers, ${repository ? "in git" : "without git"}`, async () => {
		if (repository) git(work, "init", "-q");
		writeFileSync(join(work, "a.txt"), "one\n");
		const [begun, answer, go] = [gate(), gate(), join(beside, "go")];
		steps = {
			main: [script(spawn("a")), write("mine.txt", "m\n"), begun.passed, "answer", answer.passed, "answer"],
			// One command that runs on through the first answer, and through the state kept at it.
			a: [
				edit("a.txt", "one", "two"),
				bash(`echo x > s.txt; until [ -e ${go} ]; do sleep 0.01; done; echo three >> a.txt; echo y >> s.txt`),
			],
		};
		const asked = harness.ask("Go on.", context);
		await when(() => existsSync(join(work, "s.txt")));
		begun.open();
		await asked;
		const sorted = async (number: number) => (await turnOf(number)).brief.sort();
		assert.deepEqual(await sorted(1), [
			["a.txt", "modified", 1, 1],
			["mine.txt", "added", 1, 0],
			...(repository ? [["s.txt", "added", 1, 0]] : []),
		]);
		answer.open();
		writeFileSync(go, "");
		assert.deepEqual(await sorted(2), [
			["a.txt", "modified", 1, 0],
			...(repository ? [["s.txt", "modified", 1, 0]] : []),
		]);
		await when(() => readdirSync(states).length === 0);
	});

it("has what the shell of a subagent did in another repository, by whole paths", async () => {
	for (const root of [work, beside]) {
		git(root, "init", "-q");
		for (const name of ["a.txt", "b.txt"]) writeFileSync(join(root, name), "one\n");
	}
	steps = {
		main: [
			write("a.txt", "main\n"),
			// By name from here first: what it held then is older than the state of its repository.
			write(join(beside, "b.txt"), "two\n"),
			script(spawn("a", { location: { folder: beside }, once: true })),
			"answer",
		],
		a: [bash("echo two >> a.txt; echo three >> b.txt; echo new > c.txt")],
	};
	await harness.ask("Go on.", context);
	const { files, ...turn } = await turnOf(1);
	assert.deepEqual(turn.brief, [
		["a.txt", "modified", 1, 1],
		[join(beside, "a.txt"), "modified", 1, 0],
		[join(beside, "b.txt"), "modified", 2, 1],
		[join(beside, "c.txt"), "added", 1, 0],
	]);
	assert.match(files[2]!.patch, /-one\n\+two\n\+three\n$/);
	assert.deepEqual((await turnOf(1, (await subagents())[0])).brief, [
		["a.txt", "modified", 1, 0],
		["b.txt", "modified", 1, 0],
		["c.txt", "added", 1, 0],
	]);
});

for (const repository of [false, true])
	it(`goes on after a restart of the worker, ${repository ? "in git" : "without git"}`, async () => {
		if (repository) git(work, "init", "-q");
		writeFileSync(join(work, "a.txt"), "one\n");
		const [spawned, restarted] = [gate(), gate()];
		steps = {
			main: [script(spawn("a")), "answer", "answer"],
			a: [spawned.passed, edit("a.txt", "one", "two"), restarted.passed, edit("a.txt", "two", "three")],
		};
		await harness.ask("Go on.", context);
		spawned.open();
		await when(() => read("a.txt") === "two\n" && steps.a?.[0] instanceof Promise);
		await harness.restart(context);
		restarted.open();
		const { files } = await turnOf(2);
		assert.equal(files.length, 1);
		assert.match(files[0]!.patch, /-one\n\+three\n$/);
	});
