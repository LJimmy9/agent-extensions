// A message to an agent that waits: what ends the wait, how soon, and that no result is lost or told twice.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	type InputAuthor,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import { InboxDoc, LiveDoc, ROOT_CONVERSATION_ID, type SubmissionDraft } from "@earendil-works/pi-roam/v1/worker";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import {
	bash,
	call,
	context,
	eventually,
	jobIn,
	markedIn,
	SUB,
	say,
	scripts,
	toolCalls,
	transcript,
	type World,
	world,
} from "./world.ts";

let w: World;
const TIMES = ["BACKGROUND_BASH_HAND_BACK", "BACKGROUND_BASH_CHECK_INS"];
const PERSON = { kind: "person", person: "ada", name: "Ada" } as unknown as InputAuthor;
const MESSAGE = /a message for you came in/;
const script = (code: string) => call("codemode", { code });
const marked = () => markedIn(w.t.home);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const durable = async () => (await w.h.harness(context)).durable;
const conversation = async (id = ROOT_CONVERSATION_ID) => (await (await durable()).conversation(id, context))!;
const live = async (id = ROOT_CONVERSATION_ID) => (await durable()).snapshot(LiveDoc, id, context);
const queued = async (id = ROOT_CONVERSATION_ID) => (await (await durable()).snapshot(InboxDoc, id, context))!.items;
const idle = () => eventually("idle", async () => ((await live())?.run === undefined ? true : undefined));
const running = (count = 1) => eventually("its processes", () => (marked().length >= count ? true : undefined));
const users = async (id = ROOT_CONVERSATION_ID) =>
	(await transcript(w.h, id)).filter(([role]) => role === "user").map(([, text]) => text);
/** The messages the plugin sent. */
const reports = async (id = ROOT_CONVERSATION_ID) =>
	(await users(id)).filter((text) => text.includes("Background bash"));
/** Sends `text` by `author`, as Pi Roam places it. */
const send = async (
	text: string,
	{
		id = ROOT_CONVERSATION_ID,
		whenBusy = "steer",
		author = PERSON,
	}: { id?: typeof ROOT_CONVERSATION_ID; whenBusy?: "steer" | "followUp"; author?: InputAuthor } = {},
) => (await conversation(id)).submit({ ...inputDraft(author, text, []), whenBusy } as SubmissionDraft, context);

/** Keeps what each step was given and when it was asked. */
function kept() {
	const seen: { text: string; at: number }[] = [];
	const then = (make: ReturnType<typeof say> | ((text: string) => ReturnType<typeof say>)) => (text: string) => {
		seen.push({ text, at: Date.now() });
		return typeof make === "function" ? make(text) : make;
	};
	return { seen, then };
}

afterEach(async () => {
	for (const name of TIMES) delete process.env[name];
	const left = marked();
	for (const pid of left) process.kill(pid, "SIGKILL");
	const { errors } = w.h;
	await w.close();
	assert.deepEqual(errors, []);
	assert.deepEqual(left, [], "no process of its jobs is left");
});

describe("a message", () => {
	it("hands a command, a wait and a script back within moments; the job goes on and tells its result once", async () => {
		w = await world();
		const { seen, then } = kept();
		scripts(w.h, [
			bash({ command: "echo up; sleep 7; echo END" }),
			then((text) => bash({ job: jobIn(text), action: "wait" })),
			then(script(`return (await tools.bash({ command: "sleep 600" })).output;`)),
			then((text) => bash({ job: jobIn(text), action: "wait" })),
			then((text) => bash({ job: jobIn(text), action: "stop" })),
			say("ok"),
		]);
		const asked = w.h.ask("Go.", context);
		const took: number[] = [];
		for (const at of [0, 1, 2, 3]) {
			if (at > 0) await eventually("the step before", () => seen[at - 1]);
			// Longer than a quick command.
			await pause(1_300);
			const sent = Date.now();
			await send(`NEWS ${at}`);
			took.push((await eventually("the hand-back", () => seen[at])).at - sent);
			assert.match(seen[at]!.text, MESSAGE);
			assert.match(seen[at]!.text, /is still running after/);
			// It is read in the very next request.
			assert.match((await users()).at(-1)!, new RegExp(`NEWS ${at}`));
		}
		await asked;
		console.log(`# message to the model's next request: ${took.join(", ")} ms (command, wait, script, wait for it)`);
		assert.ok(Math.max(...took) < 1_000, took.join(", "));
		assert.match(seen[0]!.text, /^up/);
		await eventually("the result", async () => ((await reports()).length > 0 ? true : undefined));
		await idle();
		await pause(300);
		const [text, ...more] = await reports();
		assert.match(text!, /finished with exit code 0 after 7 s[\s\S]*up\nEND/);
		assert.deepEqual(more, []);
	});

	it("releases every call of a round, commands, a script and a wait", async () => {
		w = await world();
		const { seen, then } = kept();
		scripts(w.h, [
			bash({ command: "sleep 601", background: true }),
			then((text) =>
				toolCalls([
					["bash", { command: "sleep 602" }],
					["bash", { command: "sleep 603" }],
					["codemode", { code: `await tools.bash({ command: "sleep 604" });` }],
					["bash", { job: jobIn(text), action: "wait" }],
				]),
			),
			then(say("Read.")),
		]);
		const asked = w.h.ask("Go.", context);
		await running(4);
		await pause(1_200);
		const sent = Date.now();
		await send("NEWS");
		await eventually("the next request", () => seen[1]);
		console.log(`# four calls released after ${seen[1]!.at - sent} ms`);
		assert.ok(seen[1]!.at - sent < 1_000);
		const results = w.h.results().slice(-4);
		assert.equal(results.filter(({ text }) => MESSAGE.test(text)).length, 4);
		await asked;
		assert.equal(marked().length, 4);
		await stopConversation(await w.h.harness(context), conversationKey(ROOT_CONVERSATION_ID), context);
		await eventually("the end of its processes", () => (marked().length === 0 ? true : undefined));
	});

	it("already queued: a quick command still answers itself, a long one is handed back after a second", async () => {
		w = await world();
		const { seen, then } = kept();
		let sent: Promise<unknown> = Promise.resolve();
		// While the model answers, so before the command starts.
		const whileThinking = (args: Record<string, unknown>) => async () => {
			sent = send("NEWS");
			await sent;
			return bash(args);
		};
		w.h.respond([
			whileThinking({ command: "sleep 0.3; echo quick" }),
			({ messages }) => {
				then(say(""))(JSON.stringify(messages.slice(-2)));
				return whileThinking({ command: "sleep 600" })();
			},
			({ messages }) => {
				then(say(""))(JSON.stringify(messages.slice(-2)));
				return bash({ job: jobIn(JSON.stringify(messages.slice(-2))), action: "stop" });
			},
			say("ok"),
		]);
		await w.h.ask("Go.", context);
		await sent;
		assert.match(seen[0]!.text, /quick[\s\S]*NEWS/);
		assert.doesNotMatch(seen[0]!.text, /still running/);
		assert.match(seen[1]!.text, /still running after 1 s[\s\S]*came in[\s\S]*NEWS/);
		assert.ok(seen[1]!.at - seen[0]!.at < 2_000);
	});

	it("withdrawn before the hand-back changes nothing; withdrawn after it leaves the job to wait for", async () => {
		w = await world();
		const { seen, then } = kept();
		scripts(w.h, [
			bash({ command: "sleep 2.5; echo WHOLE" }),
			then(bash({ command: "sleep 2.5; echo SECOND" })),
			then((text) => bash({ job: jobIn(text), action: "wait" })),
			then(say("ok")),
		]);
		const asked = w.h.ask("Go.", context);
		await running();
		// Within the first second, when no message hands anything back yet.
		assert.equal(await (await send("NEVER MIND")).abort(context), "aborted");
		await eventually("the first result", () => seen[0]);
		assert.match(seen[0]!.text, /^WHOLE\n$/);
		await running();
		await pause(1_200);
		// In one commit's distance: whether it was seen or not, nothing is lost.
		await (await send("NEVER MIND")).abort(context);
		await asked;
		assert.match(seen.at(-1)!.text, /SECOND/);
		assert.deepEqual([(await queued()).length, (await reports()).length], [0, 0]);
	});

	it("as a followUp, a write, a chat message or another plugin's news ends no wait", async () => {
		w = await world();
		const { seen, then } = kept();
		scripts(w.h, [bash({ command: "sleep 3; echo WHOLE" }), then(say("Answered.")), say("Next run.")]);
		const asked = w.h.ask("Go.", context);
		await running();
		await send("LATER", { whenBusy: "followUp" });
		const root = await conversation();
		const model = [{ role: "user", content: "A NOTE", timestamp: 1 }] as never;
		await root.submit({ type: "write", entry: { kind: "test.note", model } }, context);
		await root.submit({ type: "write", entry: { kind: "test.chat", data: "hi" } }, context);
		await send("A HOOK", { author: { kind: "plugin", plugin: "acme.hooks", name: "Hooks" } as InputAuthor });
		await asked;
		await idle();
		assert.match(seen[0]!.text, /^WHOLE\n$/);
		const all = (await transcript(w.h)).map(([, text]) => text);
		const at = (what: string) => all.findIndex((text) => text.includes(what));
		assert.ok(at("WHOLE") < at("A HOOK") && at("A HOOK") < at("Answered.") && at("Answered.") < at("LATER"));
	});

	it("at the very moment a command ends: its result is told once, by the call or by a message", async () => {
		w = await world();
		let byCall = 0;
		let byMessage = 0;
		for (let round = 0; round < 12; round++) {
			const { seen, then } = kept();
			scripts(w.h, [bash({ command: `sleep 1.3; echo ROUND-${round}-END` }), then(say("ok"))]);
			const before = (await reports()).length;
			const asked = w.h.ask("Go.", context);
			await running();
			await pause(1_225 + round * 12);
			await send("NOW");
			await asked;
			const handed = /still running/.test(seen[0]!.text);
			if (handed) await eventually("the result", async () => ((await reports()).length > before ? true : undefined));
			await idle();
			await pause(100);
			const told = (await reports()).slice(before);
			assert.equal(told.length, handed ? 1 : 0, `round ${round}: ${seen[0]!.text}`);
			assert.match(handed ? told[0]! : seen[0]!.text, new RegExp(`ROUND-${round}-END`));
			if (handed) byMessage++;
			else byCall++;
		}
		console.log(`# the end and a message at once: ${byCall} told by the call, ${byMessage} by a message`);
	});

	it("at the very moment a script ends, while the agent waits for it: told once", async () => {
		w = await world();
		let byWait = 0;
		for (let round = 0; round < 10; round++) {
			const { seen, then } = kept();
			scripts(w.h, [
				script(
					`// @options: {}\nreturn (await tools.bash({ command: "sleep 2.2; echo ROUND-${round}-END" })).output;`,
				),
				then((text) => bash({ job: jobIn(text), action: "wait" })),
				then(say("ok")),
			]);
			const before = (await reports()).length;
			const asked = w.h.ask("Go.", context);
			await running();
			await pause(1_100);
			await send("FIRST");
			await eventually("the wait", () => seen[0]);
			await pause(1_000 + round * 15);
			await send("NOW");
			await asked;
			const waited = /finished after/.test(seen[1]!.text);
			if (!waited)
				await eventually("the result", async () => ((await reports()).length > before ? true : undefined));
			await idle();
			await pause(100);
			assert.equal((await reports()).length - before, waited ? 0 : 1, `round ${round}: ${seen[1]!.text}`);
			if (waited) byWait++;
		}
		console.log(`# a script's end and a message at once: ${byWait} of 10 told by the wait`);
	});
});

describe("while an agent waits", () => {
	it("another job's result ends it, a check-in doesn't", async () => {
		process.env[TIMES[1]!] = "2,60";
		w = await world();
		const { seen, then } = kept();
		scripts(w.h, [
			bash({ command: "sleep 600", background: true }),
			then(bash({ command: "sleep 5; echo OTHER", background: true })),
			then(() => bash({ job: jobIn(seen[0]!.text), action: "wait" })),
			then(() => bash({ job: jobIn(seen[0]!.text), action: "stop" })),
			say("ok"),
		]);
		const began = Date.now();
		await w.h.ask("Go.", context);
		assert.match(seen[2]!.text, MESSAGE);
		assert.ok(seen[2]!.at - began > 4_900, "the other job's check-in ended no wait");
		const told = await reports();
		// The waited for job itself sends no check-in.
		assert.deepEqual(
			told.map((text) => /Check-in|finished/.exec(text)![0]),
			["Check-in", "finished"],
		);
	});

	it("a Stop ends the wait and the job", async () => {
		w = await world();
		for (const wait of [false, true]) {
			scripts(w.h, [
				bash({ command: "sleep 600", background: wait }),
				...(wait ? [(text: string) => bash({ job: jobIn(text), action: "wait" })] : []),
			]);
			const asked = w.h.ask("Go.", context);
			await running();
			await pause(1_200);
			await stopConversation(await w.h.harness(context), conversationKey(ROOT_CONVERSATION_ID), context);
			assert.equal((await asked).status, "unanswered");
			await eventually("the end of its processes", () => (marked().length === 0 ? true : undefined));
		}
		await pause(300);
		assert.deepEqual(await reports(), []);
	});

	it("a restart with a message queued: the command is cut off, a script goes on and is handed back for it", async () => {
		w = await world();
		const { seen, then } = kept();
		scripts(w.h, [
			toolCalls([
				["bash", { command: "sleep 600" }],
				[
					"codemode",
					{
						code: `await tools.bash({ command: "sleep 0.1" }); await tools.bash({ command: "sleep 600" }).catch(() => {}); return (await tools.bash({ command: "sleep 3; echo GOES-ON" })).output;`,
					},
				],
			]),
			then(say("ok")),
		]);
		w.h.ask("Go.", context).catch(() => {});
		await running(2);
		await pause(300);
		await send("NEWS");
		await w.h.restart(context);
		await eventually("the next request", () => seen[0]);
		const [command, handed] = w.h.results().slice(-2);
		assert.match(command!.text, /interrupted/);
		assert.match(handed!.text, MESSAGE);
		await eventually("the script's result", async () =>
			(await reports()).some((text) => /GOES-ON/.test(text)) ? true : undefined,
		);
		await idle();
		assert.equal((await reports()).length, 1);
		assert.equal((await users()).filter((text) => text.includes("NEWS")).length, 1);
	});

	it("an apply of the plugin: the wait goes on, and a message still ends it", async () => {
		w = await world();
		const { seen, then } = kept();
		scripts(w.h, [bash({ command: "sleep 6; echo END" }), then(say("ok"))]);
		const asked = w.h.ask("Go.", context);
		await running();
		await w.h.reload(context);
		await pause(1_200);
		assert.equal(seen.length, 0);
		await send("NEWS");
		await asked;
		assert.match(seen[0]!.text, MESSAGE);
		await eventually("the result", async () => ((await reports()).length > 0 ? true : undefined));
		await idle();
		assert.match((await reports())[0]!, /END/);
	});
});

describe("a subagent", () => {
	it("works all through a long command, reports only its answer, and hears the main agent and a person", async () => {
		w = await world({ more: ["subagents"] });
		const { seen, then } = kept();
		const main = kept();
		scripts(
			w.h,
			[
				script(
					`return await tools.pi__subagents__tools__spawn({ name: "worker", task: "${SUB}: check it", tools: ["bash"] });`,
				),
				say("Waiting."),
			],
			[
				bash({ command: "sleep 6; echo BUILT" }),
				then((text) => bash({ job: jobIn(text), action: "wait" })),
				then((text) => bash({ job: jobIn(text), action: "wait" })),
				then(say("SUB DONE")),
			],
		);
		await w.h.ask("Delegate.", context);
		const key = await eventually("the subagent", async () => {
			const found = /"conversation":\s*"([^"]+)"/.exec((await transcript(w.h)).map(([, text]) => text).join("\n"));
			return found?.[1] as ConversationKey | undefined;
		});
		const id = conversationId(key);
		await running();
		await pause(1_200);
		// The main agent asks how it goes, and writes to it.
		scripts(
			w.h,
			[
				script(`return await tools.pi__subagents__tools__answer({ name: "worker" });`),
				main.then(script(`return await tools.pi__subagents__tools__send({ to: "worker", message: "FROM MAIN" });`)),
				say("Sent."),
			],
			[
				then((text) => bash({ job: jobIn(text), action: "wait" })),
				then((text) => bash({ job: jobIn(text), action: "wait" })),
				then(say("SUB DONE")),
			],
		);
		await w.h.ask("Ask it.", context);
		assert.match(main.seen[0]!.text, /"state":\s*"working"/);
		await eventually("main's message read", () => seen[0]);
		assert.ok((await users(id)).at(-1)!.includes("FROM MAIN"));
		await pause(300);
		await send("FROM ADA", { id });
		await eventually("the person's message read", () => seen[1]);
		assert.ok((await users(id)).at(-1)!.includes("FROM ADA"));
		assert.ok(marked().length > 0);
		assert.ok((await live(id))?.run !== undefined);
		assert.ok(!(await users()).some((text) => text.includes("SUB")), "nothing is reported before its answer");
		await eventually("its answer", async () =>
			(await users()).some((text) => text.includes("SUB DONE")) ? true : undefined,
		);
		assert.match(seen[2]!.text, /finished with exit code 0[\s\S]*BUILT/);
		await idle();
		await pause(300);
		assert.equal((await users()).filter((text) => text.includes("SUB DONE")).length, 1);
		assert.deepEqual(await reports(id), []);
	});
});
