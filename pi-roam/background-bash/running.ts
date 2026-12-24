// The session's long calls: what `RunningCalls` serves, and what the main agent is told of its subagents'.

import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import type { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { RunningCall } from "./contract.ts";
import { type Job, jobs } from "./job.ts";
import { follow } from "./live.ts";
import { type RunningScript, scripts } from "./script.ts";
import { freeMs } from "./settings.ts";
import { othersText, short } from "./texts.ts";

export type Settings = SessionSettings | null | undefined;

/** The commands and scripts that run, a script standing for the commands it waits for. */
export function underWay(): (readonly [id: string, call: Job | RunningScript, kind: RunningCall["kind"]])[] {
	return [
		...[...jobs.values()]
			.filter((job) => job.outcome === undefined && (job.script === undefined || job.handed))
			.map((job) => [job.id, job, "command"] as const),
		// One an older version of this plugin started, before an apply, doesn't say since when it runs.
		...[...scripts]
			.filter(([, script]) => script.startedAt !== undefined)
			.map(([id, script]) => [id, script, "script"] as const),
	];
}

/** Those that ran for longer than an agent waits without a reason, oldest first. */
export function runningCalls(settings: Settings, now: number): RunningCall[] {
	return underWay()
		.filter(([, { startedAt }]) => now - startedAt >= freeMs())
		.map(([id, call, kind]) => {
			const conversation = conversationKey(call.conversation);
			const name = settings?.known === true ? settings.conversations.get(conversation)?.name : undefined;
			return {
				id,
				conversation,
				agent: name ?? null,
				kind,
				command: short(call.command),
				startedAt: call.startedAt,
				reason: call.reason ?? null,
				state: "background" in call && call.background ? ("background" as const) : ("waiting" as const),
			};
		})
		.sort((a, b) => a.startedAt - b.startedAt);
}

/** Calls `show` with the long calls now and whenever they change; `renew` looks again, `end` ends it. */
export function followCalls(settings: () => Settings, show: (calls: RunningCall[]) => void) {
	let shown = "[]";
	let timer: ReturnType<typeof setTimeout> | undefined;
	const renew = () => {
		clearTimeout(timer);
		const now = Date.now();
		const calls = runningCalls(settings(), now);
		const text = JSON.stringify(calls);
		if (text !== shown) show(calls);
		shown = text;
		// The next one that becomes long.
		const next = underWay()
			.map(([, { startedAt }]) => startedAt + freeMs() - now)
			.filter((ms) => ms > 0);
		if (next.length > 0) timer = setTimeout(renew, Math.min(...next) + 1);
	};
	const unfollow = follow(renew);
	renew();
	return {
		renew,
		end: () => {
			unfollow();
			clearTimeout(timer);
		},
	};
}

/** What the main agent reads of the other agents' long calls; nothing for any other agent, or when there are none. */
export function othersCalls(settings: Settings, reader: ConversationId, now: number): string | undefined {
	const key = conversationKey(reader);
	if (settings?.known !== true || settings.main !== key) return undefined;
	const others = runningCalls(settings, now).filter(({ conversation }) => conversation !== key);
	return others.length === 0 ? undefined : othersText(others, now);
}

/**
 * Tells the main agent of its subagents' long calls with each message it gets: added to that one request, so nothing
 * wakes it, and nothing stays in its conversation.
 */
export function tellsMain(settings: () => Settings) {
	return hook(GenerationTask, {
		beforeRequest: ({ messages }, api) => {
			const last = messages.at(-1);
			if (last?.role !== "user") return undefined;
			const text = othersCalls(settings(), api.conversationId, api.now());
			if (text === undefined) return undefined;
			const said = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content;
			return { messages: [...messages.slice(0, -1), { ...last, content: [...said, { type: "text", text }] }] };
		},
	});
}
