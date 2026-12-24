// What the main agent sees of its subagents' jobs, and what it can do with them.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { afterEach, beforeEach, it } from "node:test";
import { conversationId, type conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";
import { jobs } from "../job.ts";
import {
	bash,
	call,
	context,
	eventually,
	jobIn,
	markedIn,
	type Step,
	SUB,
	say,
	scripts,
	toolCalls,
	transcript,
	type World,
	world,
} from "./world.ts";

let w: World;
let main: Step[];
/** A process of someone else's job: another session's, by its marker. */
let foreign: ChildProcess;
const FOREIGN = "f".repeat(32);

beforeEach(() => {
	foreign = spawn("sleep", ["6789"], {
		detached: true,
		stdio: "ignore",
		env: { ...process.env, [`PI_BASH_JOB_${FOREIGN}`]: "1" },
	});
});
afterEach(async () => {
	delete process.env.BACKGROUND_BASH_HAND_BACK;
	for (const pid of markedIn(w.t.home)) process.kill(pid, "SIGKILL");
	assert.equal(foreign.exitCode ?? foreign.signalCode, null, "another session's process survived");
	foreign.kill("SIGKILL");
	const { errors } = w.h;
	await w.close();
	assert.deepEqual(errors, []);
});

/** Opens a world whose main agent spawns a subagent that follows `sub`. */
async function delegate(sub: Step[]): Promise<void> {
	w = await world({ more: ["subagents"] });
	main = [
		call("codemode", {
			code: `return await tools.pi__subagents__tools__spawn({ name: "worker", task: "${SUB}: check it", tools: null });`,
		}),
		say("Delegated."),
	];
	scripts(w.h, main, sub);
	await w.h.ask("Delegate.", context);
}

/** What the main agent's bash answers. */
async function ask(args: Record<string, unknown>): Promise<string> {
	let answer = "";
	main.length = 0;
	main.push(bash(args), (text) => {
		answer = text;
		return say("ok");
	});
	await w.h.ask("Look.", context);
	await eventually("the answer", () => answer !== "" || undefined);
	return answer;
}

/** The subagent's transcript. */
const sub = async () => {
	const said = (await transcript(w.h)).map(([, text]) => text).join("\n");
	const id = conversationId(/"conversation":\s*"([^"]+)"/.exec(said)![1]! as ReturnType<typeof conversationKey>);
	assert.notEqual(id, ROOT_CONVERSATION_ID);
	return transcript(w.h, id);
};
const subSaid = (what: string) =>
	eventually(what, async () => (await sub()).some(([, text]) => text.includes(what)) || undefined);
const running = (command: string) =>
	eventually(command, () => [...jobs.values()].find((job) => job.command === command && job.tail.read().text !== ""));

it("lists a command its subagent still waits for, reads it and stops it; the subagent is told", async () => {
	const command = "echo half; sleep 600";
	await delegate([bash({ command, reason: "It <b>sleeps</b>" }), say("SUB DONE")]);
	await running(command);
	const list = await ask({ action: "list" });
	assert.match(
		list,
		/^No jobs\.\nYour subagents' jobs[^\n]*\n- Job [0-9a-f]{8}, worker, command, running for \d+ s: "echo half; sleep 600", its reason to wait: "It <b>sleeps<\/b>"$/,
	);
	const job = jobIn(list);
	const read = await ask({ job, action: "read" });
	assert.match(read, /^worker's job\. [\s\S]*still running[\s\S]*Output:\nhalf/);
	assert.doesNotMatch(read, /comes to you/);
	assert.match(await ask({ job, action: "wait" }), /only read and stop work on it, its result goes to worker/);
	assert.match(await ask({ job, action: "checkin" }), /only read and stop work on it/);
	assert.match(
		await ask({ job, action: "stop" }),
		/is stopped, and none[\s\S]*It was worker's: "echo half; sleep 600"/,
	);
	assert.deepEqual(markedIn(w.t.home), []);
	await subSaid("SUB DONE");
	assert.ok(
		(await sub()).some(([, text]) => /The main agent stopped this command\.\nOutput so far:\nhalf/.test(text)),
	);
	assert.equal(await ask({ action: "list" }), "No jobs.");
});

it("lists, reads and stops what a finished subagent left: a background job and detached processes", async () => {
	await delegate([
		bash({ command: "echo server; sleep 601", background: true }),
		bash({ command: "echo one; nohup sleep 602 >/dev/null 2>&1 &" }),
		bash({ command: "setsid sleep 603 >/dev/null 2>&1 & echo two" }),
		bash({ command: "(setsid sleep 604 >/dev/null 2>&1 &) ; echo three" }),
		say("SUB DONE"),
	]);
	await subSaid("SUB DONE");
	const lines = (await ask({ action: "list" })).split("\n- ").slice(1);
	assert.equal(lines.length, 4);
	assert.match(lines[0]!, /^Job \w+, worker, command, running for \d+ s: "echo server; sleep 601"$/);
	for (const [at, seconds] of [602, 603, 604].entries())
		assert.match(
			lines[at + 1]!,
			new RegExp(
				`^Job \\w+, worker, command, ended \\d+ s ago, but processes it started still run: .*\\n +\\d+ sleep ${seconds}$`,
			),
		);
	assert.match(await ask({ job: jobIn(lines[1]!), action: "read" }), /finished with exit code 0[\s\S]*Output:\none/);
	for (const line of lines)
		assert.match(await ask({ job: jobIn(line), action: "stop" }), /none of its processes is left/);
	assert.deepEqual(markedIn(w.t.home), []);
	assert.equal(await ask({ action: "list" }), "No jobs.");
	const before = (await sub()).length;
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal((await sub()).length, before, "the finished subagent slept on");
});

it("lists a script once, with its calls on read, and stops it with its commands", async () => {
	const command = "echo in; sleep 600";
	await delegate([
		call("codemode", { code: `// all of it\nawait tools.bash({ command: "${command}" });` }),
		say("SUB DONE"),
	]);
	await running(command);
	const list = await ask({ action: "list" });
	assert.match(list, /jobs[^\n]*\n- Job \w+, worker, script, running for \d+ s: "\/\/ all of it…"$/);
	const job = jobIn(list);
	assert.match(
		await ask({ job, action: "read" }),
		/Its calls under way:\n- bash, for \d+ s: echo in; sleep 600[\s\S]*in/,
	);
	assert.match(await ask({ job, action: "stop" }), /is stopped, and none/);
	assert.deepEqual(markedIn(w.t.home), []);
	await subSaid("SUB DONE");
	const told = (await sub()).filter(([role]) => role === "toolResult").map(([, text]) => text);
	assert.match(told.at(-1)!, /The main agent stopped this script/);
});

it("gives a subagent nobody else's jobs, and nobody another session's", async () => {
	const answers: string[] = [];
	const keep = (next: ReturnType<typeof say>) => (text: string) => {
		answers.push(text);
		return next;
	};
	w = await world({ more: ["subagents"] });
	let own = "";
	main = [
		bash({ command: "sleep 605", background: true }),
		(text) => {
			own = jobIn(text);
			return call("codemode", {
				code: `return await tools.pi__subagents__tools__spawn({ name: "worker", task: "${SUB}: check it", tools: null });`,
			});
		},
		say("Delegated."),
	];
	scripts(w.h, main, [
		bash({ action: "list" }),
		(text) => {
			answers.push(text);
			return bash({ job: own, action: "read" });
		},
		(text) => {
			answers.push(text);
			return bash({ job: own, action: "stop" });
		},
		keep(say("SUB DONE")),
	]);
	await w.h.ask("Go.", context);
	await subSaid("SUB DONE");
	assert.equal(answers[0], "No jobs.");
	assert.match(answers[1]!, /No job \w+ here/);
	assert.match(answers[2]!, /No job \w+ here/);
	assert.equal([...jobs.values()].filter((job) => job.command === "sleep 605" && !job.stopped).length, 1);
	const list = await ask({ action: "list" });
	assert.match(list, new RegExp(`^Job ${own} running for \\d+ s: sleep 605$`));
	for (const action of ["read", "stop"])
		assert.match(await ask({ job: FOREIGN.slice(0, 8), action }), /No job ffffffff here/);
});

it("stopping a subagent ends only what it waits for, archiving it all its running jobs; what ended ones left stays", async () => {
	const waited = "echo waited; sleep 609";
	const server = "echo server; sleep 607";
	await delegate([
		bash({ command: server, background: true }),
		bash({ command: "setsid sleep 608 >/dev/null 2>&1 & echo left" }),
		bash({ command: waited }),
		say("SUB DONE"),
	]);
	await running(waited);
	const end = async (archive: boolean) => {
		main.length = 0;
		const code = `return await tools.pi__subagents__tools__stop({ name: "worker", archive: ${archive} });`;
		main.push(call("codemode", { code }), say("ok"));
		await w.h.ask("End it.", context);
	};
	const left = /ended \d+ s ago, but processes it started still run: [^\n]*\n +\d+ sleep 608$/;
	await end(false);
	await eventually(
		"the waited command's end",
		() => [...jobs.values()].every((job) => job.command !== waited) || undefined,
	);
	const stopped = await ask({ action: "list" });
	assert.match(stopped, /worker, command, running for \d+ s: "echo server; sleep 607"/);
	assert.doesNotMatch(stopped, /609/);
	assert.match(stopped, left);
	await end(true);
	await eventually("the background job's end", () => jobs.size === 0 || undefined);
	const archived = await ask({ action: "list" });
	assert.doesNotMatch(archived, /running for/);
	assert.match(archived, left);
	assert.match(await ask({ job: jobIn(archived), action: "stop" }), /none of its processes is left/);
});

it("still finds what a job left after many later ones ended", async () => {
	await delegate([
		bash({ command: "setsid sleep 606 >/dev/null 2>&1 & echo left" }),
		toolCalls(Array.from({ length: 10 }, (_, at) => ["bash", { command: `echo ${at}`, background: true }] as const)),
		say("SUB DONE"),
	]);
	await subSaid("SUB DONE");
	await eventually("the ten ended", () => jobs.size === 0 || undefined);
	const list = await ask({ action: "list" });
	assert.match(list, /still run: "setsid sleep 606[^\n]*\n +\d+ sleep 606$/);
	assert.match(await ask({ job: jobIn(list), action: "stop" }), /none of its processes is left/);
});
