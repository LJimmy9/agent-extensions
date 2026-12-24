// Jobs end to end, through a scripted model: handed back, controlled, reported and ended, detached Chromes included.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { LiveDoc, ROOT_CONVERSATION_ID, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { withScriptJobs } from "../script.ts";
import { handBackMs, MAX_WAIT_MS } from "../settings.ts";
import { withJobs } from "../tool.ts";
import {
	bash,
	call,
	context,
	eventually,
	inGroups,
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

const HANGS = fileURLToPath(new URL("./hangs.mjs", import.meta.url));
/** A Chrome that starts here (`CHROME_BIN`, with its libraries' folder in `CHROME_LIBS` when it needs one). */
const CHROME = process.env.CHROME_BIN ?? "";
const CHROME_LIBS = process.env.CHROME_LIBS ?? "";

/** What an answer says once per job when the longest wait passed. */
const LONG =
	/goes on in the background\. But 5 min is long[\s\S]*look at the output so far and find out what takes the time[\s\S]*only what you need, in parallel, or fixing the slow part[\s\S]*don't start the (command|script) again unchanged/;

/** What a running job's texts tell the agent. */
const RULES =
	/not passed or failed yet\. Don't merge, report success or build on it before its result has come, don't edit files it is testing or building[\s\S]*wait for it with action wait instead of ending your turn[\s\S]*Don't poll/;

let w: World;
let control: ChildProcess;
const TIMES = ["BACKGROUND_BASH_HAND_BACK", "BACKGROUND_BASH_SCRIPT_HAND_BACK", "BACKGROUND_BASH_CHECK_INS"];

/** Short times for a case, as the plugin's variables take them. */
function times(handBack: string, script = "120", checkIns = "120,300,900"): void {
	[handBack, script, checkIns].forEach((value, at) => {
		process.env[TIMES[at]!] = value;
	});
}

beforeEach(() => {
	// An unmarked process of the test's own, which no sweep may touch.
	control = spawn("sleep", ["600"], { detached: true, stdio: "ignore" });
});
afterEach(async () => {
	for (const name of TIMES) delete process.env[name];
	const left = marked();
	for (const pid of left) process.kill(pid, "SIGKILL");
	assert.equal(control.exitCode ?? control.signalCode, null, "the unmarked process survived");
	control.kill("SIGKILL");
	const { home } = w.t;
	const { errors } = w.h;
	await w.close();
	assert.deepEqual(errors, []);
	assert.deepEqual(left, [], "no process of its jobs is left");
	assert.deepEqual(withArguments(home), [], "no process of the case is left");
});

/** The latest tool result's text of the main agent. */
const last = () => w.h.results().at(-1)!.text;
/** The live processes of the case's jobs. */
const marked = () => markedIn(w.t.home);
/** The messages the plugin sent conversation `id`. */
const messages = async (id = ROOT_CONVERSATION_ID) =>
	(await transcript(w.h, id))
		.filter(([role, text]) => role === "user" && text.includes("Background bash"))
		.map(([, text]) => text);
/** Waits until the main conversation is idle. */
const idle = async () =>
	eventually("an idle conversation", async () => {
		const live = await (await w.h.harness(context)).durable.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context);
		return live?.run === undefined ? true : undefined;
	});
const hang = () => `CHROME_LIBS=${CHROME_LIBS} node ${HANGS} ${w.t.home} ${CHROME}`;

/** Spawns a subagent on `tools`, whose script the case gives. */
const spawnSub = (tools: readonly string[] | null) =>
	call("codemode", {
		code: `return await tools.pi__subagents__tools__spawn({ name: "worker", task: "${SUB}: check it", tools: ${JSON.stringify(tools)} });`,
	});
/** The subagent's conversation. */
const subagent = async (): Promise<ConversationKey> =>
	eventually("the subagent's conversation", async () => {
		const found = /"conversation":\s*"([^"]+)"/.exec((await transcript(w.h)).map(([, text]) => text).join("\n"));
		return found?.[1] as ConversationKey | undefined;
	});

describe("a script that prints its results, leaves two detached Chromes and never exits", () => {
	it("is handed back to the main agent at the limit, and stop ends all of it", async () => {
		times("2");
		w = await world();
		// A Chrome of the test's own that is no job's: it must survive.
		const profile = join(w.t.home, "control");
		const command =
			CHROME === ""
				? [`control ${profile}`, "sleep", "600"]
				: [CHROME, CHROME, "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`];
		const other = spawn("bash", ["-c", 'exec -a "$0" "$@"', ...command], {
			detached: true,
			stdio: "ignore",
			env: { ...process.env, LD_LIBRARY_PATH: CHROME_LIBS },
		});
		try {
			let handedBack = "";
			let groups: number[] = [];
			let chromes: number[] = [];
			const began = Date.now();
			let took = 0;
			scripts(w.h, [
				bash({ command: hang() }),
				(text) => {
					took = Date.now() - began;
					handedBack = text;
					groups = marked();
					chromes = inGroups(groups);
					return bash({ job: jobIn(text), action: "stop" });
				},
				say("12 passed."),
			]);
			assert.equal((await w.h.ask("Run the test.", context)).status, "done");
			console.log(
				`# handed back after ${took} ms; ${chromes.length} processes in its groups then, ${groups.length} of them marked; stop: ${last().split("\n")[0]}`,
			);
			assert.ok(took > 1_900 && took < 5_000, `handed back after ${took} ms`);
			assert.match(handedBack, /RESULTS: 12 passed/);
			assert.match(handedBack, RULES);
			// Chrome's helpers hide their environment, so more run than carry the marker.
			assert.ok(
				groups.length >= 3 && (CHROME === "" || chromes.length > groups.length),
				`${chromes.length} processes ran`,
			);
			assert.deepEqual(inGroups(groups), []);
			assert.match(last(), /is stopped, and none of its processes is left/);
			assert.deepEqual(withArguments(join(w.t.home, "profile-")), []);
			assert.deepEqual(marked(), []);
			assert.ok(withArguments(profile).length > 0, "the Chrome that isn't the job's survived");
			assert.deepEqual(await messages(), [], "a stop the agent asked for sends no message");
		} finally {
			process.kill(-other.pid!, "SIGKILL");
			await eventually("the control Chrome's end", () => withArguments(profile).length === 0 || undefined);
		}
	});

	it("does the same for a subagent that names only bash, which can wait for it too", async () => {
		times("2");
		w = await world({ more: ["subagents"] });
		const seen: string[] = [];
		const began = Date.now();
		let took = 0;
		const keep = (step: (text: string) => ReturnType<typeof bash>) => (text: string) => {
			seen.push(text);
			return step(text);
		};
		scripts(
			w.h,
			[spawnSub(["bash"]), say("Waiting for it.")],
			[
				bash({ command: hang() }),
				keep((text) => {
					took = Date.now() - began;
					return bash({ job: jobIn(text), action: "wait", wait: 1 });
				}),
				keep((text) => bash({ job: jobIn(text), action: "stop" })),
				keep(() => say("SUB DONE")),
			],
		);
		await w.h.ask("Delegate it.", context);
		await eventually(
			"the subagent's report",
			async () => ((await transcript(w.h)).some(([, text]) => text.includes("SUB DONE")) ? true : undefined),
			40_000,
		);
		assert.ok(took > 1_900 && took < 6_000, `handed back after ${took} ms`);
		assert.match(seen[0]!, /RESULTS: 12 passed[\s\S]*is still running/);
		assert.match(seen[1]!, /is still running[\s\S]*RESULTS: 12 passed/);
		assert.match(seen[2]!, /none of its processes is left/);
		assert.deepEqual(marked(), []);
		assert.deepEqual(withArguments(join(w.t.home, "profile-")), []);
	});
});

describe("messages", () => {
	it("a result wakes an idle main agent, once", async () => {
		times("0.3");
		w = await world();
		scripts(w.h, [bash({ command: "echo first; sleep 2; echo last; exit 7" }), say("I'll hear.")]);
		await w.h.ask("Build.", context);
		assert.deepEqual(await messages(), []);
		await eventually("the woken agent's answer", async () =>
			(await transcript(w.h)).at(-1)![1] === "Noted." ? true : undefined,
		);
		const [text, ...more] = await messages();
		assert.match(text!, /finished with exit code 7 after 2 s[\s\S]*first\nlast/);
		await new Promise((resolve) => setTimeout(resolve, 500));
		assert.deepEqual([more, (await messages()).length], [[], 1]);
	});

	it("a result wakes an idle subagent, not the main agent", async () => {
		times("0.3");
		w = await world({ more: ["subagents"] });
		scripts(
			w.h,
			[spawnSub(["bash"]), say("ok")],
			[bash({ command: "sleep 2; echo built" }), say("SUB IDLE"), say("SUB WOKE")],
		);
		await w.h.ask("Delegate.", context);
		const sub = conversationId(await subagent());
		await eventually("the subagent woken", async () =>
			(await transcript(w.h, sub)).some(([, text]) => text === "SUB WOKE") ? true : undefined,
		);
		assert.match((await messages(sub))[0]!, /finished with exit code 0[\s\S]*built/);
		assert.deepEqual(await messages(), []);
	});

	it("a check-in wakes an idle agent; checkin snoozes the next", async () => {
		times("0.2", "120", "1,60");
		w = await world();
		let snoozed = "";
		scripts(w.h, [
			bash({ command: "echo working; sleep 600" }),
			say("ok"),
			// Woken by the check-in.
			(text) => bash({ job: jobIn(text), action: "checkin", wait: 1 }),
			(text) => {
				snoozed = text;
				return say("Later.");
			},
			(text) => bash({ job: jobIn(text), action: "stop" }),
		]);
		await w.h.ask("Build.", context);
		await eventually("the second check-in's stop", async () => (last().includes("is stopped") ? true : undefined));
		const [first, second] = await messages();
		assert.match(
			first!,
			/Check-in\. Job \w+ is still running after 1 s; its last output was 1 s ago[\s\S]*Live processes:[\s\S]*sleep 600[\s\S]*working/,
		);
		assert.match(snoozed, /next check-in on job \w+ comes in 1 s/);
		assert.match(second!, /Check-in/);
		assert.deepEqual(marked(), []);
	});

	it("a wait that got the result leaves no message", async () => {
		times("0.2");
		w = await world();
		scripts(w.h, [
			bash({ command: "sleep 1; echo end" }),
			(text) => bash({ job: jobIn(text), action: "wait", wait: 5 }),
			say("Done."),
		]);
		await w.h.ask("Build.", context);
		assert.match(last(), /finished with exit code 0[\s\S]*end/);
		await new Promise((resolve) => setTimeout(resolve, 500));
		assert.deepEqual(await messages(), []);
	});
});

describe("the limit of 5 minutes", () => {
	it("caps commands, waits and the variable", () => {
		assert.equal(MAX_WAIT_MS, 300_000);
		assert.equal(handBackMs(), MAX_WAIT_MS);
		times("3600");
		assert.equal(handBackMs(), MAX_WAIT_MS);
	});

	it("shortened: it hands back a command, a wait and a script; a shorter wait counts, a timeout may be longer", async () => {
		times("2");
		w = await world();
		const seen: { text: string; ms: number }[] = [];
		let began = 0;
		const first = (args: Record<string, unknown>) => () => {
			began = Date.now();
			return bash(args);
		};
		const then = (make: (text: string) => ReturnType<typeof bash>) => (text: string) => {
			seen.push({ text, ms: Date.now() - began });
			began = Date.now();
			return make(text);
		};
		scripts(w.h, [
			first({ command: "echo up; sleep 600", timeout: 7 }),
			then((text) => bash({ job: jobIn(text), action: "wait" })),
			then(() => call("codemode", { code: 'await tools.bash({ command: "sleep 600" });' })),
			then((text) => bash({ job: jobIn(text), action: "wait" })),
			then((text) => bash({ job: jobIn(text), action: "wait", wait: 0.5 })),
			then((text) => bash({ job: jobIn(text), action: "checkin", wait: 3600 })),
			then(() => bash({ job: jobIn(seen[2]!.text), action: "stop" })),
			then(() => bash({ command: "sleep 600", wait: 0.5 })),
			then((text) => bash({ job: jobIn(text), action: "stop" })),
		]);
		await w.h.ask("Go.", context);
		for (const at of [0, 1, 2]) {
			assert.ok(seen[at]!.ms > 1_900 && seen[at]!.ms < 4_000, `answered after ${seen[at]!.ms} ms`);
			assert.match(seen[at]!.text, /is still running after/);
			assert.match(seen[at]!.text, RULES);
			assert.doesNotMatch(seen[at]!.text, /a message for you came in/);
		}
		// Said once per job: not at the second wait for the command, nor when a message or a wait of its own ended it.
		assert.deepEqual(
			seen.map(({ text }) => LONG.test(text)),
			[true, false, true, false, false, false, false, false],
		);
		// The timeout's result came in during this one.
		assert.match(seen[3]!.text, /a message for you came in/);
		assert.ok(seen[4]!.ms < 1_800 && seen[7]!.ms < 1_800, `${seen[4]!.ms}, ${seen[7]!.ms} ms`);
		assert.match(seen[5]!.text, /comes in 1 h/);
		const [text, ...more] = await messages();
		assert.match(text!, /failed after 7 s/);
		assert.deepEqual(more, []);
	});

	it("is told at the first wait it ends, also of a job in the background, and ends nothing", async () => {
		times("1.5");
		w = await world();
		const seen: string[] = [];
		const then = (make: (text: string) => ReturnType<typeof bash>) => (text: string) => {
			seen.push(text);
			return make(text);
		};
		const wait = (args: Record<string, unknown> = {}) =>
			then(() => bash({ job: jobIn(seen[0]!), action: "wait", ...args }));
		scripts(w.h, [
			bash({ command: "sleep 7; echo END", background: true }),
			wait({ wait: 0.3 }),
			// A script's own wait: its agent would not read it.
			then(() =>
				call("codemode", {
					code: `return (await tools.bash({ job: "${jobIn(seen[0]!)}", action: "wait", wait: 0.8 })).output;`,
				}),
			),
			wait(),
			wait(),
			wait({ wait: 0.3 }),
			then(() => say("Done.")),
		]);
		await w.h.ask("Go.", context);
		assert.deepEqual(
			seen.map((text) => LONG.test(text)),
			[false, false, false, true, false, false],
		);
		await eventually("the result", async () => ((await messages()).length > 0 ? true : undefined));
		assert.match((await messages())[0]!, /finished with exit code 0[\s\S]*END/);
		await idle();
	});

	it("is what the tools' descriptions say, with what to do meanwhile", async () => {
		const tools = Object.fromEntries(
			[
				withJobs({ name: "bash", description: "", parameters: { properties: {} } } as never, undefined as never),
				withScriptJobs({ name: "codemode", description: "" } as never, undefined as never),
			].map((tool) => [tool.name, tool]),
		);
		w = await world();
		const { bash: ours, codemode } = tools;
		assert.match(
			ours!.description,
			/When a message for you comes in meanwhile, or after 5 minutes, it is handed back/,
		);
		assert.match(
			ours!.description,
			/has not passed or finished: don't merge, report success[\s\S]*don't edit files it is testing or building[\s\S]*wait for the job instead of ending your turn[\s\S]*Don't poll/,
		);
		assert.match(codemode!.description, /or after 5 minutes, it is handed back[\s\S]*Don't build on a script still/);
		assert.match(ours!.description, /sign that something is wrong[\s\S]*don't start it again unchanged/);
		assert.match(JSON.stringify(ours), /at most 300 for both/);
		assert.doesNotMatch(JSON.stringify(tools), /\b10 (seconds|minutes)\b|\b600\b/);
	});
});

describe("controls", () => {
	it("take exactly one of a command and an action; list, read and a rerun's warning", async () => {
		times("0.2");
		w = await world();
		const answers: string[] = [];
		const then = (args: Record<string, unknown>) => (text: string) => {
			answers.push(text);
			return bash(args);
		};
		scripts(w.h, [
			bash({ command: "echo one; sleep 600" }),
			then({ command: "echo one; sleep 600", background: true }),
			then({ action: "list" }),
			then({ command: "ls", action: "list" }),
			then({ job: "abcdef01" }),
			then({ action: "stop" }),
			then({}),
			then({ job: "abcdef01", action: "read" }),
			(text) => {
				answers.push(text);
				return bash({ job: jobIn(answers[0]!), action: "read" });
			},
			(text) => {
				answers.push(text);
				return bash({ job: jobIn(answers[0]!), action: "stop" });
			},
			(text) => {
				answers.push(text);
				return bash({ job: jobIn(answers[1]!), action: "stop" });
			},
		]);
		await w.h.ask("Go.", context);
		assert.match(answers[1]!, /same command is already running in this folder as job/);
		assert.equal(answers[2]!.split("\n").filter((line) => line.includes("running for")).length, 2);
		assert.match(answers[3]!, /either command or a job action/);
		assert.match(answers[4]!, /with job needs an action/);
		assert.match(answers[5]!, /needs job/);
		assert.match(answers[6]!, /needs a command, or an action/);
		assert.match(answers[7]!, /No job abcdef01 here/);
		assert.match(answers[8]!, /Output:\none/);
		assert.match(last(), /is stopped/);
		assert.deepEqual(marked(), []);
	});

	it("an agent is told of its own running command only, not of another agent's", async () => {
		w = await world({ more: ["subagents"] });
		const command = "sleep 20; echo same";
		const answers: string[] = [];
		const again = (next: ReturnType<typeof say>) => (text: string) => {
			answers.push(text);
			return next;
		};
		scripts(
			w.h,
			[bash({ command, background: true }), spawnSub(["bash"]), say("ok")],
			[bash({ command, background: true }), again(bash({ command, background: true })), again(say("SUB IDLE"))],
		);
		await w.h.ask("Go.", context);
		await eventually("both answers", () => (answers.length === 2 ? true : undefined));
		assert.doesNotMatch(answers[0]!, /same command is already running/);
		const own = jobIn(answers[0]!);
		assert.match(answers[1]!, new RegExp(`same command is already running in this folder as job ${own}`));
		await eventually("the jobs' processes", () => (marked().length >= 3 ? true : undefined));
		for (const pid of marked()) process.kill(pid, "SIGKILL");
	});

	it("a finished command says what it left running, and stop ends that", async () => {
		w = await world();
		let left = "";
		scripts(w.h, [
			bash({ command: "setsid sleep 600 >/dev/null 2>&1 & sleep 0.2; echo ok" }),
			(text) => {
				left = text;
				assert.equal(marked().length, 1);
				return bash({ job: /job: "(\w+)"/.exec(text)![1], action: "stop" });
			},
		]);
		await w.h.ask("Go.", context);
		assert.match(left, /^ok\n[\s\S]*Processes it started are still running[\s\S]*sleep 600/);
		assert.deepEqual(marked(), []);
	});

	it("stop kills what ignores SIGTERM", async () => {
		times("0.3");
		w = await world();
		const stubborn = `trap "" TERM; while :; do sleep 0.2; done`;
		scripts(w.h, [
			bash({ command: `setsid bash -c '${stubborn}' & ${stubborn}` }),
			(text) => bash({ job: jobIn(text), action: "stop" }),
		]);
		await w.h.ask("Go.", context);
		assert.match(last(), /none of its processes is left/);
		assert.deepEqual(marked(), []);
	});
});

describe("a script", () => {
	it("gets an error for a command still running after its wait, and a job id at once with background", async () => {
		w = await world();
		const code = `
			let error; try { await tools.bash({ command: "echo part; sleep 600", wait: 0.5 }); } catch (e) { error = e.message; }
			const id = /Job (\\w+)/.exec(error)[1];
			const job = await tools.bash({ command: "sleep 1; echo whole; exit 2", background: true });
			const end = await tools.bash({ job: job.job, action: "wait", wait: 5 });
			const stop = await tools.bash({ job: id, action: "stop" });
			return { error, job, end, stop };`;
		scripts(w.h, [call("codemode", { code }), say("ok")]);
		await w.h.ask("Script.", context);
		const got = JSON.parse(last().slice(last().indexOf("{")));
		assert.match(got.error, /is still running after[\s\S]*Not finished[\s\S]*part/);
		assert.equal(got.job.running, true);
		assert.deepEqual([got.end.running, got.end.exitCode, got.end.output], [false, 2, "whole\n"]);
		assert.equal(got.stop.running, false);
		assert.deepEqual([marked(), await messages()], [[], []]);
	});
});

describe("what ends a job from outside", () => {
	const detached = "setsid sleep 600 & echo up; sleep 600";
	const stop = async (key: ConversationKey) => stopConversation(await w.h.harness(context), key, context);
	const gone = () => eventually("the end of its processes", () => (marked().length === 0 ? true : undefined));

	it("a Stop while its call still waits", async () => {
		w = await world();
		scripts(w.h, [bash({ command: detached })]);
		const asked = w.h.ask("Go.", context);
		await eventually("its processes", () => (marked().length >= 2 ? true : undefined));
		await stop(conversationKey(ROOT_CONVERSATION_ID));
		assert.equal((await asked).status, "unanswered");
		await gone();
		assert.deepEqual(await messages(), []);
	});

	it("a Stop after it was handed back, in a run and idle", async () => {
		times("0.2");
		w = await world();
		for (const next of [bash({ command: "sleep 30", wait: 30 }), say("ok")]) {
			scripts(w.h, [bash({ command: detached }), next]);
			const asked = w.h.ask("Go.", context);
			await eventually("the hand-back", () =>
				w.h.results().at(-1)?.text.includes("still running") ? true : undefined,
			);
			if (next === (await Promise.resolve(next)) && typeof next !== "function" && next.stopReason === "stop")
				await asked;
			else await eventually("the second command", () => (marked().length >= 3 ? true : undefined));
			await stop(conversationKey(ROOT_CONVERSATION_ID));
			await asked;
			await gone();
			await idle();
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
		assert.deepEqual(await messages(), []);
	});

	it("archiving its subagent, idle", async () => {
		times("0.2");
		w = await world({ more: ["subagents"] });
		scripts(
			w.h,
			[
				spawnSub(null),
				say("ok"),
				say("ok"),
				call("codemode", {
					code: `return await tools.pi__subagents__tools__update({ name: "worker", archived: true });`,
				}),
			],
			[bash({ command: detached }), say("SUB IDLE")],
		);
		await w.h.ask("Delegate.", context);
		const sub = await subagent();
		await eventually("the subagent idle", async () =>
			(await transcript(w.h, conversationId(sub))).some(([, text]) => text === "SUB IDLE") ? true : undefined,
		);
		await idle();
		assert.ok(marked().length >= 2);
		const objects = (await w.h.harness(context)).objects!;
		await objects.agent.archiveAgent!({ conversation: sub, archived: true }, context);
		await gone();
		assert.deepEqual(await messages(conversationId(sub)), []);
	});

	it("the end of the session's work (archived)", async () => {
		times("0.2");
		w = await world();
		scripts(w.h, [bash({ command: detached }), say("ok")]);
		await w.h.ask("Go.", context);
		assert.ok(marked().length >= 2);
		(await w.h.host.registry(WorkerRuntime, context)).value.end();
		await gone();
	});

	it("a restart: what it left is ended, it is reported lost, and never run again", async () => {
		times("0.2");
		w = await world();
		const ran = join(w.t.home, "ran");
		scripts(w.h, [bash({ command: `echo x >> ${ran}; ${detached}` }), say("ok")]);
		await w.h.ask("Go.", context);
		assert.equal(readFileSync(ran, "utf8"), "x\n");
		await w.h.restart(context);
		await gone();
		await eventually("the report", async () => ((await messages()).length > 0 ? true : undefined));
		await idle();
		assert.match((await messages())[0]!, /is lost: Pi restarted while it ran[\s\S]*up/);
		assert.equal(readFileSync(ran, "utf8"), "x\n");
		scripts(w.h, [bash({ action: "list" })]);
		await w.h.ask("List.", context);
		assert.match(last(), /is lost/);
	});

	it("an apply of the plugin doesn't: the job runs on and is still controlled", async () => {
		times("0.2");
		w = await world();
		scripts(w.h, [bash({ command: "sleep 3; echo survived" }), say("ok")]);
		await w.h.ask("Go.", context);
		const id = jobIn(last());
		await w.h.reload(context);
		scripts(w.h, [bash({ job: id, action: "wait", wait: 20 })]);
		await w.h.ask("Wait.", context);
		assert.match(last(), /finished with exit code 0[\s\S]*survived/);
	});
});
