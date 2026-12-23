// The clear in a real conversation with a faux model: what the model is sent after it, where it does nothing, where it
// is refused, and that it stays after the worker starts anew.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	refused,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, ResetEntry } from "@earendil-works/pi-roam/v1/worker";
import { clearContext } from "../clear.ts";
import { messages } from "../messages.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** The session's harness and its one conversation. */
async function opened() {
	const open = await h.harness(context);
	const [record] = (await open.durable.commit((tx) => tx.scanConversations({}, 1), context)).items;
	const conversation = await open.durable.conversation(record!.id, context);
	return { open, conversation: conversation! };
}

/** Clears it. */
async function clear(): Promise<void> {
	const { open, conversation } = await opened();
	await clearContext(open, conversation, context);
}

/** The words of the conversation's context now, the system message aside. */
async function words(): Promise<string> {
	const { messages: sent } = await (await opened()).conversation.context(context);
	return JSON.stringify(sent.filter(({ role }) => role !== "system"));
}

/** How many clears the conversation holds, and how many entries. */
async function counted(): Promise<{ readonly clears: number; readonly entries: number }> {
	const { items } = await (await opened()).conversation.entries({}, 200, undefined, context);
	return { clears: items.filter((entry) => ResetEntry.is(entry)).length, entries: items.length };
}

it("leaves nothing of the conversation in the context, keeps its entries and the prompt, and stays after a restart", async () => {
	h.respond([fauxAssistantMessage("Noted: PLATYPUS.")]);
	await h.ask("The word is PLATYPUS.", context);
	const sections = [...h.sections()];
	const before = await counted();
	await clear();
	assert.deepEqual(await counted(), { clears: 1, entries: before.entries + 1 });
	assert.equal(await words(), "[]");
	await h.restart(context);
	h.respond([fauxAssistantMessage("No idea.")]);
	await h.ask("Which word?", context);
	const after = await words();
	assert.match(after, /Which word\?/);
	assert.doesNotMatch(after, /PLATYPUS/);
	assert.ok(sections.length > 0);
	assert.deepEqual([...h.sections()], sections);
});

it("does nothing in an empty context: a new session, a second clear", async () => {
	h.respond([fauxAssistantMessage("Hi.")]);
	await h.ask("Hello.", context);
	await clear();
	const once = await counted();
	await clear();
	assert.deepEqual(await counted(), once);
});

it("leaves one mark when several clear at the same moment", async () => {
	for (let round = 1; round <= 20; round++) {
		h.respond([fauxAssistantMessage("Hi.")]);
		await h.ask(`Hello ${round}.`, context);
		await Promise.all([clear(), clear(), clear()]);
		assert.equal((await counted()).clears, round);
	}
});

it("is refused while the agent works, which works on", async () => {
	let answer = () => {};
	const waiting = new Promise<void>((resolve) => {
		answer = resolve;
	});
	let asked = () => {};
	const started = new Promise<void>((resolve) => {
		asked = resolve;
	});
	h.respond([
		async () => {
			asked();
			await waiting;
			return fauxAssistantMessage("Done.");
		},
	]);
	const run = h.ask("Take your time.", context);
	await started;
	await refused(clear(), "invalid", messages.message("working").key);
	answer();
	assert.equal((await run).status, "done");
	assert.equal((await counted()).clears, 0);
	await clear();
	assert.equal((await counted()).clears, 1);
});
