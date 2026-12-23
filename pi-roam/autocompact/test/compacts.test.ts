// The plugin in a real session with a faux model (a window of 128,000 tokens) and a small limit in the plugin's copy:
// where it compacts, that it does so once and the agent goes on, and what an apply does to an agent at work.

import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type Conversation,
	type ConversationId,
	fauxAssistantMessage,
	fauxToolCall,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessSettings } from "@earendil-works/pi-roam/v1/worker/harness";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** The copy's limit: a summary starts here, and the agent waits for it from `SMALL + 32,768` on. */
const SMALL = 30_000;

let folder: string;
let t: TestServer;
let h: TestHarness;
/** The size of each request of the agent, and each summary asked for, in tokens (about four characters each). */
let requests: number[];
let summaries: { readonly size: number; readonly maxTokens: number | undefined }[];

/** Writes `limit` into the copy. */
async function limit(tokens: number): Promise<void> {
	const source = await readFile(join(ROOT, "limits.ts"), "utf8");
	const changed = source.replace("COMPACT_AT = 200_000", `COMPACT_AT = ${tokens}`);
	assert.ok(tokens === 200_000 || changed !== source);
	await writeFile(join(folder, "limits.ts"), changed);
}

async function start(tokens: number): Promise<void> {
	await limit(tokens);
	t = await testServer({ plugins: [folder, TEST_MODEL_PROVIDER], bases: "installed" }, context);
	h = await testHarness(t, { plugins: [folder] }, context);
}

beforeEach(async () => {
	folder = await realpath(await mkdtemp(join(tmpdir(), "autocompact-")));
	await cp(ROOT, folder, {
		recursive: true,
		filter: (from) => !["node_modules", "test"].includes(basename(from)),
	});
	requests = [];
	summaries = [];
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await rm(folder, { recursive: true, force: true });
	}
});

type Answer = Parameters<TestHarness["respond"]>[0][number];

/** The model: summaries are answered as such, the agent's requests by `answers` in turn, then with "Done.". */
function model(answers: Answer[] = []): void {
	const step: Answer = async (sent, options, state, chosen) => {
		const text = JSON.stringify(sent.messages);
		const size = Math.round(text.length / 4);
		if (text.includes("context summarization assistant")) {
			summaries.push({ size, maxTokens: options?.maxTokens });
			return fauxAssistantMessage("## Goal\nSUMMARY-MARK");
		}
		requests.push(size);
		const next = answers.shift() ?? fauxAssistantMessage("Done.");
		return typeof next === "function" ? next(sent, options, state, chosen) : next;
	};
	h.respond(Array.from({ length: 200 }, () => step));
}

/** Text of about `tokens` tokens. */
const words = (tokens: number) => "word ".repeat(Math.round((tokens * 3.5) / 5));

async function conversation(id: ConversationId = ROOT_CONVERSATION_ID): Promise<Conversation> {
	return (await (await h.harness(context)).durable.conversation(id, context))!;
}

/** How many summaries `of` holds. */
async function placed(of?: ConversationId): Promise<number> {
	const { items } = await (await conversation(of)).entries({}, 500, undefined, context);
	return items.filter(({ kind }) => kind === "pi.compaction").length;
}

/** Waits until the plugin gave its limits: `reserve` for the faux model. */
async function given(reserve: number): Promise<void> {
	const settings = await h.host.registry(HarnessSettings, context);
	await until(
		settings,
		({ compaction }) => Object.values(compaction?.modelOverrides ?? {})[0]?.reserveTokens === reserve,
		context,
	);
}

/** Asks and waits for the answer, and for a summary made beside it. */
async function ask(text: string): Promise<void> {
	assert.equal((await h.ask(text, context)).status, "done");
	await (await h.harness(context)).durable.waitForIdle(context);
	const open = await h.harness(context);
	await until(open.active, (active) => !active, context);
}

it("starts one summary beside the work at the limit, and goes on in the smaller context", async () => {
	await start(SMALL);
	await given(128_000 - SMALL - 32_768);
	model();
	let asked = 0;
	while (summaries.length === 0 && asked < 12) {
		await ask(`${++asked} ${words(6_000)}`);
	}
	assert.equal(summaries.length, 1);
	assert.ok(requests.at(-1)! < SMALL + 10_000, `summarized at ${requests.at(-1)}`);
	const before = requests.at(-1)!;
	for (let more = 0; more < 2; more++) await ask("And now?");
	assert.equal(await placed(), 1);
	assert.equal(summaries.length, 1);
	assert.ok(requests.at(-1)! < before, `${requests}`);
	assert.match(JSON.stringify((await (await conversation()).context(context)).messages), /SUMMARY-MARK/);
	assert.deepEqual(h.errors, []);
	console.log("background:", { requests, summaries });
});

it("compacts a conversation far over the limit once, at the next step of an agent at work during the apply", async () => {
	await start(200_000);
	model();
	for (let round = 0; round < 6; round++) await ask(`${round} ${words(12_500)}`);
	assert.equal(await placed(), 0);
	const large = requests.at(-1)!;
	assert.ok(large > SMALL + 32_768, `${requests}`);
	let reached = () => {};
	const waiting = new Promise<void>((resolve) => {
		reached = resolve;
	});
	let answer = () => {};
	const applied = new Promise<void>((resolve) => {
		answer = resolve;
	});
	const call = () =>
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return 'step'" })], { stopReason: "toolUse" });
	const from = requests.length;
	model([
		async () => {
			reached();
			await applied;
			return call();
		},
		call(),
		call(),
		fauxAssistantMessage("All steps done."),
	]);
	const run = h.ask("Work in steps.", context);
	await waiting;
	await limit(SMALL);
	const { record } = await t.apply(context);
	assert.equal(record.stopped, null);
	await h.reload(context);
	await given(128_000 - SMALL - 32_768);
	answer();
	assert.equal((await run).status, "done");
	await (await h.harness(context)).durable.waitForIdle(context);
	const steps = requests.slice(from);
	console.log("apply under way:", { large, steps, summaries });
	assert.equal(steps.length, 4);
	assert.equal(summaries.length, 1);
	assert.equal(await placed(), 1);
	assert.ok(steps[0]! >= large);
	assert.ok(steps[1]! < SMALL + 10_000);
	assert.match(JSON.stringify((await (await conversation()).context(context)).messages), /All steps done/);
	assert.deepEqual(h.errors, []);
});

it("does not compact again and again when what it must keep is over the limit itself", async () => {
	await start(SMALL);
	await given(128_000 - SMALL - 32_768);
	const call = () =>
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return 'step'" })], { stopReason: "toolUse" });
	model();
	await ask("Hello.");
	model([call(), call(), call(), call()]);
	await ask(words(76_000));
	console.log("kept part too large:", { requests, summaries });
	assert.equal(requests.length, 6);
	assert.ok(summaries.length <= 1, `${summaries.length} summaries`);
	for (let more = 0; more < 3; more++) await ask("And now?");
	assert.ok(summaries.length <= 1, `${summaries.length} summaries`);
	// Once enough follows it, the large message is summarized too.
	await ask(words(21_000));
	await ask("Smaller now?");
	console.log("after more:", { requests, summaries });
	assert.ok(requests.at(-1)! < SMALL + 10_000);
	assert.ok(summaries.length <= 2);
});

it("holds for the session's other conversations too, as a subagent's is", async () => {
	await start(SMALL);
	await given(128_000 - SMALL - 32_768);
	model();
	const open = await h.harness(context);
	const { model: chosen } = await (await conversation()).agent(context);
	const other = await open.durable.createConversation(
		{ ownership: { kind: "ownerless" }, agent: { model: chosen! } },
		context,
	);
	const { person, name } = await owner(t, context);
	for (let round = 0; round < 6; round++) {
		const id = await open.submit(
			conversationKey(other.id),
			{ text: words(6_000), requestId: uuidv7(), author: { kind: "person", person, name } },
			context,
		);
		await (await open.durable.submission(id, context))!.wait(context);
		await until(open.active, (active) => !active, context);
	}
	assert.equal(await placed(other.id), 1);
	assert.equal(await placed(), 0);
});
