// A codemode script as a job. The model's call starts a background task and waits for it a while; the task owns the
// script, as a nested call of the same `codemode` tool. So the script is Durable's in all it does: its tools, its
// permissions, its journal and `store()`, and after a restart it goes on where it was, no finished call run again.
//
// What its calls started ends with the script, never with the model's call, which hands back a script that takes long.

import { type Context, withCancel } from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	defineTask,
	NestedCallDoc,
	type TaskId,
	type TaskRuntime,
	type ToolCall,
	type ToolExecutionApi,
	type ToolExecutionResult,
	type ToolRegistration,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { unlessMessage } from "./interrupt.ts";
import { checkInTimer, closeRow, JobsDoc, jobs, keepRow, onStops, sender, stopsOf } from "./job.ts";
import { changed } from "./live.ts";
import { backgroundBash } from "./plugin.ts";
import { type Found, scan } from "./processes.ts";
import { allowance, QUICK_MS, type Waited } from "./settings.ts";
import { lastPart } from "./tail.ts";
import { type CallUnderWay, endText, scriptCheckInText, scriptHandBackText } from "./texts.ts";

/** How much of a script's output its row keeps. */
const KEPT_BYTES = 50 * 1024;
/** The nested call's key in the task, and the task's key in the model's call. */
const KEY = "background-bash";

type ScriptInput = {
	readonly id: string;
	readonly code: string;
	readonly startedAt: number;
	/** The model's call: its task, whose abort ends the script, and its id, under which people see the script's calls. */
	readonly caller: TaskId;
	readonly callId: string;
};
type ScriptState = { phase: "start" } | { phase: "run"; script: TaskId; stops: number };
/** What a script came to: the part of its tool result the model's call passes on. */
type ScriptResult = {
	output: { type: "text"; text: string }[];
	isError: boolean;
	details?: never;
	diagnostics?: never;
};
type ScriptRuntime = TaskRuntime<ScriptInput, ScriptState, ScriptResult, object>;

/** A script while it runs in this process. */
export type RunningScript = Waited & {
	readonly conversation: ConversationId;
	readonly script: TaskId;
	readonly command: string;
	readonly startedAt: number;
	/** Who waits for its end: they tell it, no message does. */
	waiting: number;
	checkInAt: (time: number) => void;
	/** The main agent stopped it, not its own. */
	stoppedBy?: "main";
	/** Ends it and every process its commands started; answers what is still there. */
	stop(): Promise<Found>;
};

/** The running scripts by job id, on `globalThis` for the same reason as `jobs`. */
const SCRIPTS = Symbol.for("jl.background-bash.scripts");
const shared = globalThis as { [SCRIPTS]?: Map<string, RunningScript> };
shared[SCRIPTS] ??= new Map();
export const scripts: Map<string, RunningScript> = shared[SCRIPTS];

const DESCRIPTION = `
You wait for a script at most 30 seconds. Then, or when a message for you comes in, it is handed back: you get a job id, it runs on, and its result comes to you as a message. bash({ job, action }) controls it like a command's job. Inside a script, bash waits for its command to finish, however long (one that runs out of its \`wait\` is an error). Don't build on a script still running.`;

/** The base `codemode`, its scripts run as jobs; `task`: the script task as this plugin's code installs it. */
export function withScriptJobs(base: ToolRegistration, task: ReturnType<typeof scriptTask>): ToolRegistration {
	/** Runs a script here; it sees no `codemode` among its tools, as without this plugin. */
	const inPlace: ToolRegistration["execute"] = (args, api, context) =>
		base.execute(
			args,
			{
				...api,
				agent: async (ctx) => {
					const agent = await api.agent(ctx);
					return { ...agent, callable: agent.callable.filter(({ name }) => name !== base.name) };
				},
			},
			context,
		);
	return {
		...base,
		description: base.description + DESCRIPTION,
		// The script task calls it by its name.
		callers: ["model", "tools"],
		execute: async (args, api, context) => {
			const input = (await api.getTask(api.taskId, context))?.input as
				| { kind?: string; parent?: TaskId }
				| undefined;
			if (input?.kind === "nested") {
				const parent = await api.getTask(input.parent!, context);
				if (parent?.kind !== task.definition.name) throw new Error("A tool can't start a script");
				return inPlace(args, api, context);
			}
			// Without bash the agent could not control the job.
			const { tools } = await api.agent(context);
			if (!tools.some(({ name }) => name === "bash")) return inPlace(args, api, context);
			// A script that ran in the call itself (before this plugin did this) goes on there after a restart: started as a
			// job, it would run its commands again. `c1` is code mode's key of its first call.
			if ((await api.snapshot(NestedCallDoc, api.taskId, "c1", context))?.taskId !== undefined)
				return inPlace(args, api, context);
			return start(task, (args as { code: string }).code, api, context);
		},
	};
}

/** Runs `code` as a job and waits for it: its own result when it ends in time, else what hands it back. */
async function start(
	task: ReturnType<typeof scriptTask>,
	code: string,
	api: ToolExecutionApi,
	context: Context,
): Promise<ToolExecutionResult> {
	// A memo and a key: this call runs again after a restart, and must find the script it started.
	const { id, startedAt } = await api.memo(
		backgroundBash.id("script"),
		{ id: crypto.randomUUID().slice(0, 8), startedAt: api.now() },
		context,
	);
	const script = await api.createTask(
		task,
		{ id, code, startedAt, caller: api.taskId, callId: api.callId },
		{ ownership: { kind: "conversation" }, background: true, key: KEY },
		context,
	);
	const ran = api.now() - startedAt;
	const { ms } = allowance({ unreasoned: ran }, undefined);
	const waited = await unlessMessage(
		api,
		Math.max(0, QUICK_MS - ran),
		(ctx) => endedWithin(api, script, ms, ctx),
		context,
	);
	const env = api.env;
	const ended = await api.commit(async (tx) => {
		const state = (await tx.task(script))?.state;
		if (state?.status === "terminal") return state.outcome;
		await keepRow(tx, api.conversationId, id, {
			command: code,
			cwd: env?.cwd ?? "",
			script,
			startedAt,
			status: "running",
			output: "",
			truncated: false,
		});
		return undefined;
	}, context);
	if (ended === undefined) {
		const running = scripts.get(id);
		if (running !== undefined)
			Object.assign(running, { unreasoned: Math.min(api.now() - startedAt, ran + ms), told: true });
		const calls = await callsUnderWay(api, await scriptOf(api, script, context), context);
		return {
			output: [
				{
					type: "text",
					text: scriptHandBackText(id, api.now() - startedAt, calls, waited === "message" ? waited : "asked"),
				},
			],
		};
	}
	if (ended.status === "completed") return ended.result as unknown as ToolExecutionResult;
	throw new Error(`The script ended without a result (${ended.status})`);
}

/** Waits at most `ms` for the end of `task`; answers whether it ended. */
export async function endedWithin(api: ToolExecutionApi, task: TaskId, ms: number, context: Context): Promise<boolean> {
	const waiting = withCancel(context);
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			api.waitForTask(task, waiting.context).then(() => true),
			new Promise<false>((resolve) => {
				timer = setTimeout(() => resolve(false), Math.max(0, ms));
			}),
		]);
	} finally {
		clearTimeout(timer);
		waiting.cancel(new Error("No longer waiting"));
	}
}

/** The nested codemode call of script task `task`; none before it started. */
export async function scriptOf(
	api: Pick<ToolExecutionApi, "getTask">,
	task: TaskId,
	context: Context,
): Promise<TaskId | undefined> {
	const checkpoint = (await api.getTask(task, context))?.state.checkpoint as { script?: TaskId } | undefined;
	return checkpoint?.script;
}

/** The calls script `script` waits for now; `processes`: with the live processes of its commands. */
export async function callsUnderWay(
	reader: Pick<ToolExecutionApi, "snapshot" | "getTask" | "now">,
	script: TaskId | undefined,
	context: Context,
	processes = false,
): Promise<CallUnderWay[]> {
	const calls: CallUnderWay[] = [];
	if (script === undefined) return calls;
	// From the records code mode keeps of its calls, `c1`, `c2`, ...: `pi.live` drops a script's calls at each request.
	for (let at = 1; ; at++) {
		const made = await reader.snapshot(NestedCallDoc, script, `c${at}`, context);
		if (made?.taskId === undefined) return calls;
		if (made.result !== undefined) continue;
		const input = (await reader.getTask(made.taskId, context))?.input as { call: ToolCall } | undefined;
		if (input === undefined) continue;
		const { name, arguments: args } = input.call;
		const job = [...jobs.values()].find((each) => each.caller === made.taskId);
		const { command } = args as { command?: unknown };
		calls.push({
			name,
			subject: typeof command === "string" ? command : JSON.stringify(args),
			...(job === undefined
				? {}
				: {
						ranMs: reader.now() - job.startedAt,
						output: job.tail.read().text,
						quietMs: reader.now() - job.lastOutputAt,
						processes: processes && job.env !== undefined ? (await scan(job.env, job.marker)).processes : [],
					}),
		});
	}
}

/** The script task's definition; `archived`: whether a conversation is put away (it gets no messages). */
export function scriptTask(archived: (conversation: ConversationId) => boolean) {
	return defineTask<ScriptInput, ScriptState, ScriptResult>({
		name: backgroundBash.id("script"),
		version: 1,
		initial: () => ({ phase: "start" }),
		phases: {
			start: ({ input }, runtime, context) =>
				runtime.commit(async (tx) => {
					// What `executeTool()` writes, but for the slot: the script's own calls show under the model's call.
					const member = await tx.doc(NestedCallDoc, runtime.taskId, KEY, null);
					const { callId } = input;
					const call = {
						type: "toolCall",
						id: callId,
						name: "codemode",
						arguments: { code: input.code },
					} as const;
					const script = await tx.createTask(
						ToolTask,
						{ kind: "nested", parent: runtime.taskId, parentCallId: callId, key: KEY, call },
						{ ownership: { kind: "task", taskId: runtime.taskId } },
					);
					member.kind = "nested";
					member.taskId = script;
					return {
						status: "running",
						checkpoint: { phase: "run", script, stops: await stopsOf(tx, runtime.conversationId) },
					};
				}, context),
			// Also what runs again after a restart: it only waits, the script's own task goes on by itself.
			run: ({ input, state }, runtime, context) => run(input, state.checkpoint, archived, runtime, context),
		},
		abort: (task, runtime, context) =>
			runtime.commit(async (tx) => {
				await closeRow(tx, runtime, task.input.id, "stopped", []);
				return { status: "terminal", outcome: { status: "aborted" } };
			}, context),
	});
}

async function run(
	{ id, code, startedAt, caller }: ScriptInput,
	{ script, stops }: { readonly script: TaskId; readonly stops: number },
	archived: (conversation: ConversationId) => boolean,
	runtime: ScriptRuntime,
	context: Context,
): Promise<void> {
	const { conversationId } = runtime;
	const post = await sender(archived, runtime, context);
	let stopping: Promise<Found> | undefined;
	const stop = () => {
		stopping ??= (async () => {
			const commands = () => [...jobs.values()].filter((job) => job.script === script);
			// The script first, so that it doesn't go on when its command ends.
			const before = commands();
			await runtime.abortOwned(script, context);
			const found = await Promise.all([...new Set([...before, ...commands()])].map((job) => job.stop()));
			return {
				supported: found.every(({ supported }) => supported),
				processes: found.flatMap(({ processes }) => processes),
			};
		})();
		return stopping;
	};
	/** `stop`, where nobody waits for it. */
	const end = () => void stop().catch((error) => context.abortSignal?.aborted || runtime.report(error));
	const checkIns = checkInTimer(startedAt, runtime, async () => {
		const kept = (await runtime.snapshot(JobsDoc, conversationId, context))?.jobs[id];
		if (kept === undefined || entry.waiting > 0) return;
		const reader = { snapshot: runtime.snapshot, getTask: runtime.getTask, now: () => runtime.now() };
		const calls = await callsUnderWay(reader, script, context, true);
		await runtime.commit(async (tx) => {
			if (stopping === undefined && entry.waiting === 0)
				await post(tx, scriptCheckInText(id, kept, runtime.now(), calls));
			return undefined;
		}, context);
	});
	const entry: RunningScript = {
		conversation: conversationId,
		script,
		command: code,
		startedAt,
		waiting: 0,
		checkInAt: checkIns.at,
		stop,
	};
	scripts.set(id, entry);
	changed();
	const unwatch = await onStops(runtime, stops, end, context);
	// A cancelled call takes its script with it, as without this plugin. A handed back one completed.
	runtime.waitForTask(caller, context).then(
		({ state }) => {
			if (state.outcome.status !== "completed") end();
		},
		() => {},
	);
	try {
		await runtime.waitForTask(script, context);
		const left = (await stopping)?.processes ?? [];
		const stored = (await runtime.snapshot(NestedCallDoc, runtime.taskId, KEY, context))?.result;
		const result = entry.stoppedBy === undefined ? resultOf(stored) : STOPPED_BY_MAIN;
		await runtime.commit(async (tx) => {
			const row = (await tx.doc(JobsDoc, conversationId)).jobs[id];
			// No row: the model's call still waits, and takes the result.
			if (row !== undefined) {
				const whole = textOf(result);
				const output = lastPart(whole, KEPT_BYTES);
				const ended = {
					...row,
					status: stopping === undefined ? ("finished" as const) : ("stopped" as const),
					endedAt: runtime.now(),
					...(result.isError ? { failed: true as const } : {}),
					output,
					truncated: output.length < whole.length,
					...(left.length === 0 ? {} : { left: [...left] }),
				};
				await keepRow(tx, conversationId, id, ended);
				if (stopping === undefined && entry.waiting === 0)
					await post(tx, endText(id, ended, KEPT_BYTES), imagesOf(result));
			}
			return { status: "terminal", outcome: { status: "completed", result } };
		}, context);
	} finally {
		checkIns.end();
		unwatch();
		scripts.delete(id);
		changed();
	}
}

/** What a script comes to when the main agent stopped it. */
const STOPPED_BY_MAIN: ScriptResult = {
	output: [{ type: "text", text: "The main agent stopped this script." }],
	isError: true,
};

/** The tool result the nested call `stored`: its output came back as a program's value (one item bare). */
function resultOf(stored: unknown): ScriptResult {
	if (stored === undefined || stored === null)
		return { output: [{ type: "text", text: "The script ended without a result." }], isError: true };
	const { structuredOutput: value, isError, details, diagnostics } = stored as Record<string, unknown>;
	const output =
		value === undefined || value === ""
			? []
			: typeof value === "string"
				? [{ type: "text", text: value }]
				: [value].flat();
	return {
		output,
		isError: isError === true,
		...(details === undefined ? {} : { details }),
		diagnostics: diagnostics ?? [],
	} as unknown as ScriptResult;
}

type Block = { readonly type: string; readonly text?: string };
type Diagnostics = readonly { readonly severity: string; readonly message: string }[];

/** A result's text, with what its diagnostics say (a thrown error is only there). */
function textOf(result: ScriptResult): string {
	const said = (result.output as readonly Block[]).flatMap(({ text }) => (text === undefined ? [] : [text]));
	const remarks = ((result.diagnostics ?? []) as Diagnostics).map(
		({ severity, message }) => `[${severity}] ${message}`,
	);
	return [...said, ...remarks].join("\n");
}

/** The pictures the script showed. */
export function imagesOf(result: ScriptResult): readonly { readonly type: "image"; data: string; mimeType: string }[] {
	return (result.output as readonly Block[]).filter(({ type }) => type === "image") as never;
}
