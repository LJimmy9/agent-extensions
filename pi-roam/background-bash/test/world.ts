// A test's Pi: the real server in this process on a temporary data directory and home, and one session's worker on a
// scripted model, with this plugin, the coding tools and this machine's environment. Nothing of an installed Pi is read
// or written, and no model is paid for.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type AssistantMessage,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type Message,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";

export { context };
export const ROOT = fileURLToPath(new URL("../", import.meta.url));

export type World = { readonly t: TestServer; readonly h: TestHarness; close(): Promise<void> };

/** Opens a world; `plugin`: with this plugin (else plain Pi, to compare); `more`: built-in plugins beside. */
export async function world(
	options: { readonly plugin?: boolean; readonly more?: readonly string[] } = {},
): Promise<World> {
	const plugin = options.plugin === false ? [] : [ROOT];
	const t = await testServer({ plugins: [...plugin, TEST_MODEL_PROVIDER] }, context);
	try {
		const machine = await t.host.root(
			async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
			context,
		);
		const built = ["environments", "tools", ...(options.more ?? [])].map((name) => builtInPlugin(name));
		const h = await testHarness(
			t,
			{
				plugins: [...plugin, ...built],
				location: { machine, folder: t.home } as Location,
				settings: options.more === undefined ? "fixture" : "agent thing",
			},
			context,
		);
		const close = async () => {
			try {
				await h.close(context);
			} finally {
				await t.close(context);
			}
		};
		return { t, h, close };
	} catch (error) {
		await t.close(context);
		throw error;
	}
}

/** An answer calling tool `name`. */
export function call(name: string, args: Record<string, unknown>): AssistantMessage {
	return fauxAssistantMessage([fauxToolCall(name, args as never)], { stopReason: "toolUse" });
}

/** An answer calling several tools at once, each its name and arguments. */
export function toolCalls(calls: readonly (readonly [string, Record<string, unknown>])[]): AssistantMessage {
	const parts = calls.map(([name, args]) => fauxToolCall(name, args as never));
	return fauxAssistantMessage(parts, { stopReason: "toolUse" });
}

/** An answer calling bash. */
export const bash = (args: Record<string, unknown>) => call("bash", args);

/** A final answer. */
export const say = (text: string) => fauxAssistantMessage([fauxText(text)]);

/** The text of a message's parts. */
export function textOf(message: Message): string {
	const { content } = message as { readonly content?: unknown };
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part: { readonly text?: string }) => part.text ?? "").join("");
}

/** Every entry's messages of conversation `id` (the main one by default), oldest first, as `[role, text]`. */
export async function transcript(h: TestHarness, id = ROOT_CONVERSATION_ID): Promise<[string, string][]> {
	const conversation = await (await h.harness(context)).durable.conversation(id, context);
	const page = await conversation!.entries({ order: "ascending" }, 500, undefined, context);
	return page.items.flatMap((entry) =>
		((entry.model ?? []) as readonly Message[]).map((m) => [m.role, textOf(m)] as [string, string]),
	);
}

/** Waits until `read` answers something, at most `ms`. */
export async function eventually<T>(
	what: string,
	read: () => Promise<T | undefined> | T | undefined,
	ms = 15_000,
): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = await read();
		if (value !== undefined && value !== false) return value;
		if (Date.now() > end) throw new Error(`never came: ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

/**
 * The live processes marked as a job's that work in `folder`, by pid. Read straight from `/proc`, and only for a case's
 * own folder: jobs of a Pi in use on this machine are none of a test's business.
 */
export function markedIn(folder: string): number[] {
	return readdirSync("/proc")
		.filter((name) => /^\d+$/.test(name))
		.filter((pid) => {
			try {
				return (
					readlinkSync(`/proc/${pid}/cwd`) === folder &&
					/(^|\0)PI_BASH_JOB_[0-9a-f]{32}=1/.test(readFileSync(`/proc/${pid}/environ`, "latin1"))
				);
			} catch {
				return false;
			}
		})
		.map(Number);
}

/** The live processes whose command line holds `text` (Chrome's helpers hide their environment). */
export function withArguments(text: string): string[] {
	return execFileSync("ps", ["-ww", "-eo", "pid=,stat=,args="], { encoding: "utf8" })
		.split("\n")
		.filter((line) => line.includes(text) && !/^\s*\d+\s+Z/.test(line));
}

/** The job id a tool result names. */
export function jobIn(text: string): string {
	const id = /[Jj]ob ([0-9a-f]{8})/.exec(text)?.[1];
	if (id === undefined) throw new Error(`no job in: ${text}`);
	return id;
}

/** A step of a script: an answer, or a function making one from the last tool result's text (a job's id is in it). */
export type Step = AssistantMessage | ((last: string) => AssistantMessage);

/** The word a test's subagent finds in its task: requests with it are the subagent's. */
export const SUB = "SUBAGENT-TASK";

/**
 * Lets the main agent and a subagent each follow their own script, however their requests interleave; out of steps, an
 * agent answers "Noted.".
 */
export function scripts(h: TestHarness, main: Step[], sub: Step[] = []): void {
	const next: FauxResponseStep = ({ messages }) => {
		const own = messages.some((message) => message.role === "user" && textOf(message).includes(SUB));
		const step = (own ? sub : main).shift() ?? say("Noted.");
		const last = messages.findLast((message) => message.role === "toolResult");
		return typeof step === "function" ? step(last === undefined ? "" : textOf(last)) : step;
	};
	h.respond(Array.from({ length: 100 }, () => next));
}

/** The live processes in the process groups `groups` lead, by pid. */
export function inGroups(groups: readonly number[]): number[] {
	return execFileSync("ps", ["-eo", "pid=,pgid=,stat="], { encoding: "utf8" })
		.split("\n")
		.map((line) => line.trim().split(/\s+/))
		.filter(([, group, state]) => groups.includes(Number(group)) && !state?.startsWith("Z"))
		.map(([pid]) => Number(pid));
}
