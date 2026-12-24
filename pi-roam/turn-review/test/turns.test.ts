// Turns and calls read from a conversation's entries.

import assert from "node:assert/strict";
import { it } from "node:test";
import { callsIn, type EntryLike, failuresOf, lineOf, readTurns } from "../turns.ts";

const entry = (id: number, message: object): EntryLike => ({ id, model: [message] });
const asks = (id: number, call: string, name: string, args: object) =>
	entry(id, { role: "assistant", content: [{ type: "toolCall", id: call, name, arguments: args }] });
const says = (id: number, stopReason = "stop") =>
	entry(id, { role: "assistant", stopReason, timestamp: id * 10, content: [{ type: "text", text: "Done" }] });
const result = (id: number, call: string, more: object = {}) =>
	entry(id, { role: "toolResult", toolCallId: call, content: [{ type: "text", text: "out" }], ...more });
const listed = [
	{ name: "read", args: '{"path":"a.ts"}', status: "ok", durationMs: 3 },
	{ name: "write", args: '{"content":"cut sho', subject: { path: "b.ts" }, status: "error", error: "no" },
];
const entries = [
	asks(1, "x", "codemode", { code: "// @options: {}\n// Read both\nreturn 1" }),
	result(2, "x", { details: { calls: listed } }),
	says(3, "aborted"),
	asks(4, "y", "bash", { command: "ls" }),
	result(5, "y", { isError: true, durationMs: 1.4 }),
	says(6),
	says(7),
];

it("counts a script's own calls, and carries a stopped run to the next answer", () => {
	const turns = readTurns(entries, { first: 1, calls: 0, failed: 0 });
	assert.deepEqual(turns, [
		{ entry: 6, at: 60, first: 1, calls: 3, failed: 2 },
		{ entry: 7, at: 70, first: 7, calls: 0, failed: 0 },
	]);
});

it("counts the same read in parts", () => {
	const open = { first: 1, calls: 0, failed: 0 };
	const turns = [...readTurns(entries.slice(0, 3), open), ...readTurns(entries.slice(3), open)];
	assert.equal(turns[0]?.calls, 3);
	assert.equal(turns[0]?.first, 1);
});

it("counts as failed what the rows of the calls say, whichever way they ended", () => {
	const row = (status: string) => ({ name: "bash", args: '{"command":"ls"}', status });
	const cases: readonly (readonly [failed: number, isError: boolean, inside: readonly string[]])[] = [
		[0, false, []],
		[1, true, []],
		// The script itself went well, the command in it did not.
		[1, false, ["ok", "error"]],
		[2, false, ["error", "ok", "error"]],
		// One that failed by itself, by a call of it, and one stopped.
		[1, true, ["ok"]],
		[1, true, ["ok", "error"]],
		[0, false, ["ok", "cancelled"]],
		[1, true, ["cancelled", "running"]],
	];
	const all = cases.flatMap(([, isError, inside], at) => [
		asks(2 * at + 1, `${at}`, "codemode", { code: "return 1" }),
		result(2 * at + 2, `${at}`, { isError, details: { calls: inside.map(row) } }),
	]);
	const calls = callsIn(all);
	assert.deepEqual(
		calls.map(({ status, calls }) => failuresOf(status === "error", calls)),
		cases.map(([failed]) => failed),
	);
	const [turn] = readTurns([...all, says(99)], { first: 1, calls: 0, failed: 0 });
	assert.equal(turn?.failed, 7);
	// A call whose result never came is stopped, not failed.
	const [stopped] = callsIn([asks(1, "x", "bash", { command: "ls" })]);
	assert.deepEqual([stopped?.status, failuresOf(false, stopped?.calls ?? [])], ["cancelled", 0]);
});

it("names a script by its comment and lists its calls, one with cut arguments by its file", () => {
	const [script, bash] = callsIn(entries);
	assert.equal(script?.title, "Read both");
	assert.deepEqual(
		script?.calls.map(({ name, input, status }) => [name, input, status]),
		[
			["read", "a.ts", "ok"],
			["write", "b.ts", "error"],
		],
	);
	assert.deepEqual([bash?.input, bash?.output, bash?.status, bash?.ms], ["ls", "out", "error", 1]);
});

it("names a script with one call by what that does, its arguments cut short or not", () => {
	const args = '{"command":"cd /a/b; git status \\"x\\" | he';
	const [script] = callsIn([
		asks(1, "x", "codemode", { code: "// @options: {}\nreturn 1" }),
		result(2, "x", { details: { calls: [{ name: "bash", args, status: "ok" }] } }),
	]);
	assert.equal(script?.title, 'git status "x" | he…');
	assert.equal(script?.calls[0]?.input, 'cd /a/b; git status "x" | he…');
});

it("tells a command by what follows its change of folder", () => {
	assert.equal(lineOf("cd ~/x && ls\npwd"), "ls");
	assert.equal(lineOf("cd '/a b'\ncat y"), "cat y");
	assert.equal(lineOf("cd /a"), "cd /a");
	assert.equal(lineOf(JSON.stringify({ query: "x", count: 2 }, null, 1)), '"query": "x", "count": 2');
});
