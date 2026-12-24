// A conversation's entries read as turns (`readTurns`) and one turn's calls (`callsIn`). Plain functions of entries.
// A turn is all since the answer before, and ends with an answer that calls nothing: a run stopped or failed on the way
// belongs to the next answer.

import { originOf } from "./kinds.ts";
import type { ScriptCall, TurnCall } from "./own.ts";

/** What is read of an entry. */
export type EntryLike = { readonly id: number; readonly model?: readonly unknown[] };

type Part = {
	readonly type: string;
	readonly text?: string;
	readonly id?: string;
	readonly name?: string;
	readonly arguments?: unknown;
};
type Message = {
	readonly role: string;
	readonly content?: readonly Part[] | string;
	readonly timestamp?: number;
	readonly stopReason?: string;
	readonly toolCallId?: string;
	readonly isError?: boolean;
	readonly durationMs?: number;
	readonly details?: unknown;
};
type Listed = {
	readonly name: string;
	readonly args: string;
	readonly status: string;
	readonly durationMs?: number;
	readonly error?: string;
	readonly subject?: unknown;
};

/** Code mode's tool: a script. */
const SCRIPT = "codemode";
/** What is sent of one input or output (characters). */
const TEXT_MAX = 20_000;

/** The calls counted so far in a turn still open. */
export type Counted = { calls: number; failed: number };
/** A turn that ended: its answer's entry and time, its first entry, and its calls. */
export type Ended = Counted & { readonly entry: number; readonly at: number; readonly first: number };

/** The turns that end in `entries`; `open` (its first entry and counts) is carried on from the entries before. */
export function readTurns(entries: readonly EntryLike[], open: Counted & { first: number }): Ended[] {
	const ended: Ended[] = [];
	for (const entry of entries) {
		const message = messageOf(entry);
		if (message?.role === "toolResult") {
			const listed = listedOf(message);
			// A script counts as the calls it made; one that made none counts itself.
			open.calls += Math.max(1, listed.length);
			open.failed += failuresOf(message.isError === true, listed);
		} else if (message !== undefined && isAnswer(message)) {
			const { calls, failed, first } = open;
			ended.push({ entry: entry.id, at: message.timestamp ?? 0, first, calls, failed });
			open.calls = 0;
			open.failed = 0;
			open.first = entry.id + 1;
		}
	}
	return ended;
}

/** What a call counts for among the failed: a script for the calls in it that failed, any other that `failed` for one. */
export function failuresOf(failed: boolean, calls: readonly { readonly status: string }[]): number {
	const inside = calls.filter(({ status }) => status === "error").length;
	return inside === 0 && failed ? 1 : inside;
}

/** The calls the agent made in `entries`, a script's own in it. */
export function callsIn(entries: readonly EntryLike[]): TurnCall[] {
	const results = new Map<string, Message>();
	for (const entry of entries) {
		const message = messageOf(entry);
		if (message?.role === "toolResult" && message.toolCallId !== undefined) results.set(message.toolCallId, message);
	}
	const calls: TurnCall[] = [];
	for (const entry of entries) {
		const message = messageOf(entry);
		if (message?.role !== "assistant") continue;
		for (const part of partsOf(message)) {
			if (part.type !== "toolCall") continue;
			const result = results.get(part.id ?? "");
			const name = part.name ?? "";
			const script = name === SCRIPT;
			const input = inputOf(part.arguments);
			const listed = result === undefined ? [] : listedOf(result);
			calls.push({
				id: part.id ?? "",
				name,
				script,
				title: script ? titleOf(input, listed) : "",
				input: cut(input),
				output: cut(result === undefined ? "" : wordsOf(result)),
				status: result === undefined ? "cancelled" : result.isError === true ? "error" : "ok",
				ms: whole(result?.durationMs),
				calls: listed.map(scriptCall),
			});
		}
	}
	return calls;
}

function scriptCall({ name, args, status, durationMs, error, subject }: Listed): ScriptCall {
	return {
		name,
		input: cut(listedInput(args, subject)),
		status: status === "ok" || status === "error" ? status : "cancelled",
		ms: whole(durationMs),
		error: cut(error ?? ""),
	};
}

/** A script's call's input: `args` is JSON that may be cut short, then the file it was on says more. */
function listedInput(args: string, subject: unknown): string {
	try {
		return inputOf(JSON.parse(args));
	} catch {
		return pathOf(subject) ?? cutInput(args) ?? args;
	}
}

/** The command, code or path that arguments cut short begin with. */
function cutInput(args: string): string | undefined {
	const text = /^\s*\{\s*"(?:command|code|path)"\s*:\s*"((?:[^"\\]|\\u[0-9a-fA-F]{4}|\\["\\/bfnrt])*)/.exec(args)?.[1];
	return text === undefined ? undefined : `${JSON.parse(`"${text.replace(/\p{Cc}/gu, " ")}"`)}…`;
}

/** The line that tells what `text` does: its first, past a change of folder. */
export function lineOf(text: string): string {
	// Arguments written out: all of them, on one line.
	if (text.startsWith("{\n"))
		return text
			.slice(1)
			.replace(/\n?\}$/, "")
			.replace(/\s*\n\s*/g, " ")
			.trim();
	const rest = text.trimStart().replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+?)\s*(?:;|&&|\n)\s*/, "");
	return (rest === "" ? text.trimStart() : rest).split("\n", 1)[0] ?? "";
}

/** The one thing a call's arguments are about: a command, a path, a script's code; else all of them. */
function inputOf(args: unknown): string {
	if (typeof args !== "object" || args === null) return args === undefined ? "" : String(args);
	const { command, code } = args as { command?: unknown; code?: unknown };
	if (typeof code === "string") return code;
	if (typeof command === "string") return command;
	const path = pathOf(args);
	if (path !== undefined) return path;
	return Object.keys(args).length === 0 ? "" : JSON.stringify(args, null, 1);
}

function pathOf(value: unknown): string | undefined {
	const path = (value as { path?: unknown } | null | undefined)?.path;
	return typeof path === "string" ? path : undefined;
}

/** What a script is called: the comment it opens with, else what its one call does, else the tools it called. */
function titleOf(code: string, listed: readonly Listed[]): string {
	for (const line of code.split("\n")) {
		const text = line.trim();
		if (text === "" || text.startsWith("// @")) continue;
		if (text.startsWith("//")) return text.replace(/^\/+\s*/, "");
		break;
	}
	const calls = listed.map(scriptCall);
	const [only] = calls;
	if (only !== undefined && calls.length === 1 && only.input !== "") return lineOf(only.input);
	const times = new Map<string, number>();
	for (const { name } of calls) {
		const { tool } = originOf(name);
		times.set(tool, (times.get(tool) ?? 0) + 1);
	}
	return Array.from(times, ([name, count]) => (count === 1 ? name : `${name} ×${count}`)).join(", ");
}

/** Whether `message` ends a turn: an answer with no calls after it, neither stopped nor failed. */
function isAnswer(message: Message): boolean {
	if (message.role !== "assistant" || message.stopReason === "aborted" || message.stopReason === "error") return false;
	return !partsOf(message).some((part) => part.type === "toolCall");
}

function listedOf(message: Message): readonly Listed[] {
	const calls = (message.details as { calls?: unknown } | null | undefined)?.calls;
	if (!Array.isArray(calls)) return [];
	return calls.filter((call): call is Listed => typeof call?.name === "string" && typeof call?.args === "string");
}

function messageOf(entry: EntryLike): Message | undefined {
	return entry.model?.[0] as Message | undefined;
}

function partsOf(message: Message): readonly Part[] {
	return typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
}

function wordsOf(message: Message): string {
	return partsOf(message)
		.flatMap((part) => (part.type === "text" ? [part.text ?? ""] : part.type === "image" ? ["[picture]"] : []))
		.join("\n")
		.trimEnd();
}

function cut(text: string): string {
	return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}\n…` : text;
}

function whole(ms: number | undefined): number | null {
	return ms === undefined ? null : Math.max(0, Math.round(ms));
}
