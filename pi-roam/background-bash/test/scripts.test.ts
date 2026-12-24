// Codemode scripts as jobs, end to end through a scripted model.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { LiveDoc, ROOT_CONVERSATION_ID, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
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
	transcript,
	type World,
	withArguments,
	world,
} from "./world.ts";

let w: World;
const TIMES = ["BACKGROUND_BASH_HAND_BACK", "BACKGROUND_BASH_CHECK_INS"];
const times = (handBack: string, checkIns = "120,300,900") => {
	[process.env[TIMES[0]!], process.env[TIMES[1]!]] = [handBack, checkIns];
};
const script = (code: string) => call("codemode", { code });
const last = () => w.h.results().at(-1)!.text;
const marked = () => markedIn(w.t.home);
const messages = async (id = ROOT_CONVERSATION_ID) =>
	(await transcript(w.h, id))
		.filter(([role, text]) => role === "user" && text.includes("Background bash"))
		.map(([, text]) => text);
const message = (count = 1) => eventually(`message ${count}`, async () => (await messages())[count - 1], 40_000);
const live = async () => (await w.h.harness(context)).durable.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context);
const idle = () => eventually("idle", async () => ((await live())?.run === undefined ? true : undefined));
const gone = () => eventually("the end of its processes", () => (marked().length === 0 ? true : undefined));
const settle = () => new Promise((resolve) => setTimeout(resolve, 700));
/** Lines of the case's file `name`: what ran, and how often. */
const ran = (name = "ran") =>
	existsSync(join(w.t.home, name)) ? readFileSync(join(w.t.home, name), "utf8").trim().split("\n") : [];

afterEach(async () => {
	for (const name of TIMES) delete process.env[name];
	const left = marked();
	for (const pid of left) process.kill(pid, "SIGKILL");
	// Not to be read once the case ended the session.
	const slots = await live().then(
		(now) => now?.nestedTools,
		() => undefined,
	);
	const { home } = w.t;
	const { errors } = w.h;
	await w.close();
	assert.deepEqual(errors, []);
	assert.deepEqual(left, [], "no process of its jobs is left");
	assert.deepEqual(withArguments(home), [], "no process of the case is left");
	assert.equal(slots, undefined, "no call is shown as under way");
});

describe("a slow script", () => {
	it("with one 8 s command is handed back at the limit and later gives the whole result, once", async () => {
		times("2");
		w = await world();
		const began = Date.now();
		let took = 0;
		scripts(w.h, [
			script(`const r = await tools.bash({ command: "echo first; sleep 8; echo LAST" }); return ["REAL", r];`),
			(text) => {
				took = Date.now() - began;
				return say(text.slice(0, 1));
			},
		]);
		await w.h.ask("Go.", context);
		assert.match(last(), /Job \w{8}, this script, is still running after 2 s\.[\s\S]*Not finished/);
		assert.match(last(), /- bash, for 2 s: echo first; sleep 8[\s\S]*first/);
		assert.match(last(), /is there a shorter way[\s\S]*don't run the script again beside it/);
		assert.ok(!last().includes("REAL"));
		assert.ok(took > 1_900 && took < 3_500, `${took} ms`);
		const text = await message();
		const after = Date.now() - began;
		assert.ok(after > 7_900 && after < 11_000, `${after} ms`);
		assert.match(text, /a script, finished after 8 s/);
		assert.match(text, /\["REAL",\{"output":"first\\nLAST\\n","truncated":false,"exitCode":0\}\]/);
		await idle();
		await settle();
		assert.equal((await messages()).length, 1);
		console.log(`# handed back after ${took} ms, result after ${after} ms`);
	});

	it("may give its command a longer wait than the agent's, and gets the whole result", async () => {
		times("2");
		w = await world();
		const began = Date.now();
		let took = 0;
		scripts(w.h, [
			script(`const r = await tools.bash({ command: "sleep 4; echo LAST", wait: 3e6 }); return ["REAL", r];`),
			() => {
				took = Date.now() - began;
				return say("ok");
			},
		]);
		await w.h.ask("Go.", context);
		assert.match(last(), /this script, is still running after 2 s/);
		assert.ok(took > 1_900 && took < 4_500, `${took} ms`);
		assert.match(
			await message(),
			/finished after 4 s[\s\S]*\["REAL",\{"output":"LAST\\n","truncated":false,"exitCode":0\}\]/,
		);
		await idle();
	});

	it("runs its commands in order to the end, and commands at once together", async () => {
		times("0.5");
		w = await world();
		const run = (name: string, time: string) =>
			`await tools.bash({ command: "sleep ${time}; echo ${name} >> ran; echo ${name}" })`;
		scripts(w.h, [
			script(`const all = [];
				all.push(${run("a", "0.3")}); all.push(${run("b", "0.4")}); all.push(${run("c", "0.8")});
				const both = await Promise.all([1, 2].map((n) => tools.bash({ command: "sleep 0.3; echo p" + n })));
				return [...all, ...both].map((r) => r.output.trim() + r.exitCode).join(" ");`),
			say("ok"),
		]);
		await w.h.ask("Go.", context);
		assert.match(last(), /still running after/);
		assert.match(await message(), /a0 b0 c0 p10 p20/);
		assert.deepEqual(ran(), ["a", "b", "c"]);
		await idle();
	});

	it("that hangs checks in with its command, and stop ends it all, the rest of it never run", async () => {
		times("0.3", "0.8,60");
		w = await world();
		scripts(w.h, [
			script(
				`try { await tools.bash({ command: "echo results; setsid sleep 600 & sleep 600" }); } catch {} await tools.bash({ command: "echo x >> ran" });`,
			),
			say("ok"),
		]);
		await w.h.ask("Go.", context);
		const id = jobIn(last());
		assert.match(await message(), /Check-in[\s\S]*- bash[\s\S]*Live processes:[\s\S]*sleep 600[\s\S]*results/);
		await idle();
		scripts(w.h, [
			bash({ action: "list" }),
			bash({ job: id, action: "read" }),
			bash({ job: id, action: "checkin", wait: 60 }),
			bash({ job: id, action: "stop" }),
			say("ok"),
		]);
		await w.h.ask("Stop it.", context);
		const [list, read, checkin, stop] = w.h.results().slice(-4);
		assert.match(list!.text, new RegExp(`Job ${id} running for`));
		assert.match(read!.text, /still running[\s\S]*- bash[\s\S]*results/);
		assert.match(checkin!.text, /comes in 1 min/);
		assert.match(stop!.text, /is stopped, and none of its processes is left/);
		assert.deepEqual(marked(), []);
		await settle();
		assert.deepEqual(ran(), []);
		assert.equal((await messages()).length, 1);
		scripts(w.h, [bash({ action: "list" })]);
		await w.h.ask("List.", context);
		assert.match(last(), new RegExp(`^Job ${id} was stopped after`));
	});

	it("keeps store(), pictures and errors; a wait takes the result and leaves no message", async () => {
		times("0.3");
		w = await world();
		const png =
			"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const slow = `await tools.bash({ command: "sleep 1" });`;
		const code = `${slow} store("kept", 42); image("${png}"); text("shown");`;
		const pictures = async (role: string) => {
			const conversation = await (await w.h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context);
			const { items } = await conversation!.entries({ order: "ascending" }, 500, undefined, context);
			return items
				.flatMap(({ model }) => (model ?? []) as readonly { role: string; content?: unknown }[])
				.filter((each) => each.role === role && JSON.stringify(each.content).includes('"image"')).length;
		};
		scripts(w.h, [script(code), say("ok")]);
		await w.h.ask("Go.", context);
		assert.match(await message(), /shown/);
		assert.equal(await pictures("user"), 1);
		await idle();
		scripts(w.h, [script(`return load("kept") + 1;`)]);
		await w.h.ask("Load.", context);
		assert.match(last(), /43/);
		scripts(w.h, [
			script(code),
			(text) => bash({ job: jobIn(text), action: "wait", wait: 10, reason: "It ends soon" }),
		]);
		await w.h.ask("Wait.", context);
		assert.match(last(), /a script, finished after[\s\S]*shown/);
		assert.equal(await pictures("toolResult"), 1);
		await settle();
		assert.equal((await messages()).length, 1);
		scripts(w.h, [script(`${slow} throw new Error("BROKEN");`), say("ok")]);
		await w.h.ask("Fail.", context);
		assert.match(await message(2), /a script, failed after[\s\S]*BROKEN/);
		await idle();
	});

	it("ends at its own timeout_ms, its command with it", async () => {
		times("0.3");
		w = await world();
		scripts(w.h, [
			script(`// @options: {"timeout_ms": 1200}\nawait tools.bash({ command: "sleep 600 & sleep 600" });`),
			say("ok"),
		]);
		await w.h.ask("Go.", context);
		assert.match(await message(), /failed after 1 s[\s\S]*timed out/i);
		await gone();
		await idle();
	});
});

describe("what ends or interrupts a script", () => {
	const hang = `await tools.bash({ command: "echo x >> ran; setsid sleep 600 & sleep 600" });`;

	it("a Stop, before and after it was handed back", async () => {
		w = await world();
		for (const limit of ["10", "0.3"]) {
			times(limit);
			scripts(w.h, [script(hang), say("ok")]);
			const asked = w.h.ask("Go.", context);
			await eventually("its processes", () => (marked().length >= 2 ? true : undefined));
			if (limit === "0.3") await asked;
			await stopConversation(await w.h.harness(context), conversationKey(ROOT_CONVERSATION_ID), context);
			await asked;
			await gone();
			await idle();
		}
		await settle();
		assert.deepEqual(await messages(), []);
	});

	it("the end of the session's work (archived)", async () => {
		times("0.3");
		w = await world();
		scripts(w.h, [script(hang), say("ok")]);
		await w.h.ask("Go.", context);
		assert.ok(marked().length >= 2);
		(await w.h.host.registry(WorkerRuntime, context)).value.end();
		await gone();
		await settle();
	});

	for (const [when, limit] of [
		["after it was handed back", "0.3"],
		["before", "3"],
	] as const)
		it(`a restart ${when}: it goes on, no command runs again, the cut one is an error`, async () => {
			times(limit);
			w = await world();
			scripts(w.h, [
				script(`const one = await tools.bash({ command: "echo one >> ran; echo ONE" });
					let two; try { two = await tools.bash({ command: "echo two >> ran; sleep 600" }); } catch (e) { two = e.message; }
					const three = await tools.bash({ command: "echo three >> ran; echo THREE; sleep 4" });
					return { one, two, three };`),
				say("ok"),
				say("ok"),
			]);
			const asked = w.h.ask("Go.", context).catch(() => undefined);
			await eventually("the second command", () => (ran().length === 2 ? true : undefined));
			if (limit === "0.3") await asked;
			await w.h.restart(context);
			const text = await message();
			assert.match(text, /finished after[\s\S]*ONE[\s\S]*interrupted and may have partially run[\s\S]*THREE/);
			await idle();
			await settle();
			assert.deepEqual(ran(), ["one", "two", "three"]);
			assert.equal((await messages()).length, 1);
		});

	it("an apply of the plugin doesn't: it runs on and is still controlled", async () => {
		times("0.3");
		w = await world();
		scripts(w.h, [script(`return (await tools.bash({ command: "sleep 3; echo survived" })).output;`), say("ok")]);
		await w.h.ask("Go.", context);
		const id = jobIn(last());
		await w.h.reload(context);
		scripts(w.h, [bash({ job: id, action: "wait", wait: 20, reason: "It ends soon" })]);
		await w.h.ask("Wait.", context);
		assert.match(last(), /finished after[\s\S]*survived/);
	});
});

describe("who gets it", () => {
	const spawn = (tools: readonly string[]) =>
		script(
			`return await tools.pi__subagents__tools__spawn({ name: "worker", task: "${SUB}: check it", tools: ${JSON.stringify(tools)} });`,
		);
	const subagent = async () =>
		eventually("the subagent", async () => {
			const found = /"conversation":\s*"([^"]+)"/.exec((await transcript(w.h)).map(([, text]) => text).join("\n"));
			return found === null ? undefined : conversationId(found[1] as never);
		});

	it("a subagent that names codemode and bash, archived with its script running", async () => {
		times("0.3");
		w = await world({ more: ["subagents"] });
		const stay = `await tools.bash({ command: "sleep 600" });`;
		scripts(w.h, [spawn(["codemode", "bash"])], [script(stay), say("SUB IDLE")]);
		await w.h.ask("Delegate.", context);
		const sub = await subagent();
		const texts = () => transcript(w.h, sub).then((all) => all.map(([, text]) => text));
		await eventually("the subagent idle", async () => ((await texts()).includes("SUB IDLE") ? true : undefined));
		assert.ok((await texts()).some((text) => /this script, is still running/.test(text)));
		await idle();
		const { objects } = await w.h.harness(context);
		await objects!.agent.archiveAgent!({ conversation: conversationKey(sub), archived: true }, context);
		await gone();
		await settle();
		assert.deepEqual(await messages(sub), []);
	});

	it("not a subagent without bash, which could not control it", async () => {
		times("0.3");
		w = await world({ more: ["subagents"] });
		const busy = `await tools.pi__subagents__tools__list({}); let n = 0; for (let i = 0; i < 8e7; i++) n += i; return "WHOLE";`;
		scripts(w.h, [spawn(["codemode"])], [script(busy), say("SUB DONE")]);
		await w.h.ask("Delegate.", context);
		const sub = await subagent();
		const texts = () => transcript(w.h, sub).then((all) => all.map(([, text]) => text));
		await eventually("the subagent done", async () => ((await texts()).includes("SUB DONE") ? true : undefined));
		const whole = (await texts()).find((text) => text.includes("WHOLE") && text.includes("Wall time"));
		assert.ok(Number(/Wall time:? ([\d.]+)/.exec(whole!)?.[1]) > 0.3, whole);
		assert.ok(!(await texts()).some((text) => text.includes("still running")));
		await idle();
	});

	it("a script whose time goes elsewhere than to bash", async () => {
		times("0.3");
		w = await world();
		scripts(w.h, [script(`let n = 0; for (let i = 0; i < 5e7; i++) n += i; return "WHOLE";`), say("ok")]);
		await w.h.ask("Go.", context);
		assert.match(last(), /still running[\s\S]*It waits for no call right now/);
		assert.match(await message(), /finished after[\s\S]*WHOLE/);
		await idle();
	});

	it("sees the same tools in scripts and the same prompt as without the plugin", async () => {
		const look = async () => {
			const code = `let error; try { await tools.codemode({ code: "return 1" }); } catch (e) { error = String(e); } return { error, found: await api({ query: "codemode run script" }) };`;
			scripts(w.h, [script(code), say("ok")]);
			await w.h.ask("Look.", context);
			const agent = await (await w.h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context);
			const { items } = await agent!.entries({ order: "ascending" }, 500, undefined, context);
			const prompt = JSON.stringify(items.filter(({ kind }) => kind === "pi.system"));
			const part = /<codemode>.*?<\/codemode>/.exec(prompt)?.[0];
			return { answer: last().replace(/Wall time .*/, ""), part };
		};
		w = await world({ plugin: false });
		const plain = await look();
		await w.close();
		w = await world();
		const ours = await look();
		assert.equal(ours.answer, plain.answer);
		assert.ok(plain.part !== undefined);
		// Only bash's own result differs, which has a job.
		assert.equal(ours.part!.replace("exitCode?, job?, running? }", "exitCode }"), plain.part);
	});
});
