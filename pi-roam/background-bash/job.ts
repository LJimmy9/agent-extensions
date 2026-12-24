// A command as a job: a background Durable task of the conversation that ran it. The command runs in the task and not
// in the tool call, because what a call started ends with the call.
//
// What a running job needs in memory (the tool to run, its output, who waits for it) is a `Job` in `jobs`. A task that
// finds none was interrupted by a restart: it ends what the command left behind and reports the job lost. It never
// runs the command again.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineDoc,
	defineTask,
	type ExecutionEnv,
	type TaskId,
	type TaskRuntime,
	type ToolExecutionApi,
	type ToolRegistration,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { StopsDoc } from "@earendil-works/pi-roam/v1/worker/sessions";
import { changed } from "./live.ts";
import { backgroundBash } from "./plugin.ts";
import { type Found, scan, sweep } from "./processes.ts";
import { checkInsMs, type Waited } from "./settings.ts";
import { lastPart, Tail } from "./tail.ts";
import { checkInText, endText } from "./texts.ts";

/** What is kept of a job its conversation knows: handed back, or finished with processes left. */
export type JobRow = {
	command: string;
	cwd: string;
	/** What its processes carry; none for a script, whose commands are jobs themselves. */
	marker?: string;
	/** A script's job: the task that runs it (`script.ts`). */
	script?: TaskId;
	/** A script that ended with an error. */
	failed?: true;
	startedAt: number;
	endedAt?: number;
	status: "running" | "finished" | "stopped" | "lost";
	exitCode?: number;
	/** Why it ended without an exit code (its `timeout`, a failure to start). */
	error?: string;
	output: string;
	truncated: boolean;
	fullOutputPath?: string;
	/** The processes it left running, or that a stop couldn't end. */
	left?: string[];
};

/** A conversation's jobs by id: the running ones and the last few that ended. */
export const JobsDoc = defineDoc<{ jobs: { [id: string]: JobRow } }>({
	kind: backgroundBash.id("jobs"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ jobs: {} }),
	checkpointWhen: () => true,
});

/** How many ended jobs a conversation keeps, as many again that left processes, and how much of each one's output. */
const KEPT_JOBS = 8;
const KEPT_BYTES = 50 * 1024;

type JobInput = {
	readonly id: string;
	readonly marker: string;
	readonly command: string;
	readonly startedAt: number;
	/** The conversation's Stops when it started: one more ends the job. */
	readonly stops: number;
};
type JobState = { phase: "run" };
type JobRuntime = TaskRuntime<JobInput, JobState, null, object>;
/** What a job's and a script's task share of their runtimes. */
type Runtime = Pick<JobRuntime, "conversation" | "conversationId" | "now" | "report" | "setTimer" | "watchDoc">;

/** What the base tool came to: its result, or what it threw. */
export type Outcome =
	| { readonly ok: true; readonly value: Awaited<ReturnType<ToolRegistration["execute"]>> }
	| { readonly ok: false; readonly error: unknown };

/** Who waits for a job's end. */
type Waiter = (ended: boolean) => void;

/** One command while it runs. */
export class Job implements Waited {
	readonly id: string;
	readonly marker: string;
	readonly command: string;
	readonly cwd: string;
	readonly conversation: ConversationId;
	readonly startedAt: number;
	/** The tool call that started it, and the script that made this call. */
	readonly caller: TaskId;
	readonly script: TaskId | undefined;
	readonly tail: Tail;
	lastOutputAt: number;
	started = false;
	/** The agent knows it as a job: its end and its check-ins are sent, unless someone waits. */
	handed = false;
	timedOut = false;
	exitCode: number | undefined;
	fullOutputPath: string | undefined;
	outcome: Outcome | undefined;
	/** Processes left when it ended. */
	left: readonly string[] = [];
	reason: string | undefined;
	unreasoned = 0;
	told = false;
	/** Started to go on in the background, as a server. */
	background = false;
	/** Set at the first stop; the job then ends without a message. */
	stopped = false;
	/** The main agent stopped it, not its own. */
	stoppedBy: "main" | undefined;
	env: ExecutionEnv | undefined;
	/** The call that started it, until that returns: its output goes there too. */
	call: ToolExecutionApi | undefined;
	/** Sends the next check-in at this time (set while it runs). */
	checkInAt: ((time: number) => void) | undefined;
	readonly #run: (api: ToolExecutionApi, context: Context) => Promise<Outcome>;
	readonly #cancel = new AbortController();
	readonly #waiters = new Set<Waiter>();
	#stopping: Promise<Found> | undefined;

	constructor(
		tool: ToolRegistration,
		args: { readonly command: string; readonly timeout?: number },
		call: ToolExecutionApi,
		env: ExecutionEnv,
		script?: TaskId,
	) {
		const hex = crypto.randomUUID().replaceAll("-", "");
		this.id = hex.slice(0, 8);
		// Its own name, not only its own value: a job started inside another job then carries both markers.
		this.marker = `PI_BASH_JOB_${hex}`;
		this.command = args.command;
		this.cwd = env.cwd;
		this.conversation = call.conversationId;
		this.caller = call.taskId;
		this.script = script;
		this.startedAt = call.now();
		this.lastOutputAt = this.startedAt;
		this.call = call;
		const limits = tool.outputLimits;
		this.tail = new Tail(limits?.maxBytes ?? KEPT_BYTES, limits?.maxLines ?? 2000);
		this.#run = async (api, context) => {
			try {
				return { ok: true, value: await tool.execute(args, api, context) };
			} catch (error) {
				return { ok: false, error };
			}
		};
	}

	/** Runs the base tool in the job's task, on the task's environment with the marker added. */
	async run(env: ExecutionEnv, now: () => number, context: Context): Promise<Outcome> {
		this.env = env;
		const call = this.call!;
		const marked: ExecutionEnv = new Proxy(env, {
			get: (target, key) => {
				if (key === "exec") return exec;
				const value = Reflect.get(target, key, target) as unknown;
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const exec: ExecutionEnv["exec"] = async (command, options, ctx) => {
			const result = await env.exec(command, { ...options, env: { ...options?.env, [this.marker]: "1" } }, ctx);
			if (result.ok) this.exitCode = result.value.exitCode;
			else if (result.error.code === "timeout") this.timedOut = true;
			this.fullOutputPath = (result.ok ? result.value : result.error).spillPath;
			return result;
		};
		const api: ToolExecutionApi = {
			...call,
			env: marked,
			now,
			output: (chunk, skipped) => {
				this.lastOutputAt = now();
				this.tail.push(typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk), skipped !== undefined);
				this.call?.output(chunk, skipped);
			},
			// The call's own begins with a reason (`tool.ts`).
			retainedOutput: () =>
				(this.reason === undefined ? this.call?.retainedOutput() : undefined) ?? this.tail.read(),
			diagnostic: (diagnostic) => this.call?.diagnostic(diagnostic),
		};
		return this.#run(api, withAbortSignal(this.#cancel.signal, context));
	}

	/**
	 * Waits at most `ms` for the end; answers whether it ended. An end someone waits for is theirs to tell: no message
	 * is sent then. `late` runs at the time limit itself, before anything else can happen.
	 */
	wait(ms: number, context: Context, late?: () => void): Promise<boolean> {
		if (this.outcome !== undefined) return Promise.resolve(true);
		const signal = context.abortSignal;
		return new Promise((resolve, reject) => {
			const leave = () => {
				this.#waiters.delete(waiter);
				clearTimeout(timer);
				signal?.removeEventListener("abort", aborted);
			};
			const waiter: Waiter = (ended) => {
				leave();
				if (!ended) late?.();
				resolve(ended);
			};
			const aborted = () => {
				leave();
				reject(signal?.reason);
			};
			// No limit is no timer: Node takes one past its longest (24 days) for 1 ms.
			const timer = ms < 2 ** 31 ? setTimeout(() => waiter(false), ms) : undefined;
			this.#waiters.add(waiter);
			if (signal?.aborted) aborted();
			else signal?.addEventListener("abort", aborted, { once: true });
		});
	}

	get awaited(): boolean {
		return this.#waiters.size > 0;
	}

	/** It ended with `outcome`; answers whether someone waited for it. */
	end(outcome: Outcome): boolean {
		this.outcome = outcome;
		changed();
		const { awaited } = this;
		for (const waiter of [...this.#waiters]) waiter(true);
		return awaited;
	}

	/** Ends its processes, detached ones too; answers what is still there. A second stop joins the first. */
	stop(): Promise<Found> {
		this.stopped = true;
		this.#stopping ??= (async () => {
			try {
				return this.env === undefined ? { supported: true, processes: [] } : await sweep(this.env, this.marker);
			} finally {
				// Where the sweep couldn't reach it (no `/proc`), this still kills the command's own process group.
				this.#cancel.abort(new Error("The job was stopped"));
			}
		})();
		return this.#stopping;
	}

	/** Its row now. */
	row(now: number): JobRow {
		const { text, truncated } = this.tail.read();
		const { outcome, exitCode, fullOutputPath } = this;
		return {
			command: this.command,
			cwd: this.cwd,
			marker: this.marker,
			startedAt: this.startedAt,
			...(outcome === undefined ? {} : { endedAt: now }),
			status: outcome === undefined ? "running" : this.stopped ? "stopped" : "finished",
			...(exitCode === undefined ? {} : { exitCode }),
			...(outcome?.ok === false && !this.stopped ? { error: messageOf(outcome.error) } : {}),
			output: text,
			truncated,
			...(fullOutputPath === undefined ? {} : { fullOutputPath }),
			...(this.left.length === 0 ? {} : { left: [...this.left] }),
		};
	}
}

/**
 * The jobs running in this process by id. On `globalThis`, so an apply that loads this plugin's code anew still finds
 * the ones the old code started.
 */
const KEY = Symbol.for("jl.background-bash.jobs");
const shared = globalThis as { [KEY]?: Map<string, Job> };
shared[KEY] ??= new Map();
export const jobs: Map<string, Job> = shared[KEY];

/** How often conversation `id` was stopped. */
export async function stopsOf(tx: Tx, id: ConversationId): Promise<number> {
	return (await tx.doc(StopsDoc, id)).count;
}

/** Calls `stopped` at a Stop of the task's conversation beyond its first `stops`; answers what ends that. */
export async function onStops(
	runtime: Runtime,
	stops: number,
	stopped: () => void,
	context: Context,
): Promise<() => void> {
	const watch = await runtime.watchDoc(StopsDoc, runtime.conversationId, context);
	const see = (count: number) => {
		if (count > stops) stopped();
	};
	watch?.start(async (call) => {
		if (call.kind === "value") see(call.value.count);
	});
	if (watch !== undefined) see(watch.value.count);
	return () => void watch?.stop();
}

/** A picture in a message. */
type Image = { readonly type: "image"; data: string; mimeType: string };

/**
 * Answers what admits a text to the task's conversation in `tx`: it joins a run under way, or wakes an idle
 * conversation; one that is `archived` gets nothing.
 */
export async function sender(
	archived: (conversation: ConversationId) => boolean,
	runtime: Runtime,
	context: Context,
): Promise<(tx: Tx, text: string, images?: readonly Image[]) => Promise<void>> {
	const conversation = await runtime.conversation(runtime.conversationId, context);
	return async (tx, text, images = []) => {
		if (conversation === undefined || archived(runtime.conversationId)) return;
		const author = { kind: "plugin", plugin: backgroundBash.name, name: "Background bash" } as const;
		const draft = inputDraft(author, text, []);
		await conversation.admit(tx, { ...draft, content: [...draft.content, ...images], whenBusy: "steer" });
	};
}

/** Creates `job`'s task in `tx`, a background one: no Stop, idle wait or end of a run ends it by itself. */
export async function startJob(tx: Tx, task: ReturnType<typeof jobTask>, job: Job): Promise<void> {
	const { id, marker, command, startedAt, conversation: conversationId } = job;
	// Opened here also so that it exists: only a document that is there can be watched.
	const stops = await stopsOf(tx, conversationId);
	await tx.createTask(
		task,
		{ id, marker, command, startedAt, stops },
		{ ownership: { kind: "conversation" }, conversationId, background: true },
	);
}

/** Writes job `id`'s row in `tx` and drops the oldest ended ones. A row that says it ended stays. */
export async function keepRow(tx: Tx, conversation: ConversationId, id: string, row: JobRow): Promise<void> {
	const { jobs: rows } = await tx.doc(JobsDoc, conversation);
	if (row.status === "running" && rows[id]?.endedAt !== undefined) return;
	rows[id] = { ...row };
	const ended = Object.keys(rows).filter((each) => rows[each]!.endedAt !== undefined);
	ended.sort((a, b) => rows[b]!.endedAt! - rows[a]!.endedAt!);
	// Counted apart: without its row nobody could find the processes a job left.
	const left = ended.filter((each) => rows[each]!.left !== undefined);
	const clean = ended.filter((each) => rows[each]!.left === undefined);
	for (const old of [...left.slice(KEPT_JOBS), ...clean.slice(KEPT_JOBS)]) delete rows[old];
}

/** The job task's definition; `archived`: whether a conversation is put away (it gets no messages). */
export function jobTask(archived: (conversation: ConversationId) => boolean) {
	const run = async (job: Job, input: JobInput, runtime: JobRuntime, context: Context): Promise<void> => {
		const unwatch = await onStops(runtime, input.stops, () => void job.stop(), context);
		const post = await sender(archived, runtime, context);
		const checkIns = checkInTimer(job.startedAt, runtime, async () => {
			// Not yet handed back, or someone waits: they see it themselves.
			if (!job.handed || job.awaited || job.env === undefined) return;
			const { processes } = await scan(job.env, job.marker);
			await runtime.commit(async (tx) => {
				if (job.outcome === undefined && !job.stopped && !job.awaited)
					await post(tx, checkInText(job, runtime.now(), processes));
				return undefined;
			}, context);
		});
		job.checkInAt = checkIns.at;
		try {
			const env = await runtime.env(context);
			if (env === undefined) throw new Error("background-bash: the conversation works nowhere");
			const outcome = await job.run(env, () => runtime.now(), context);
			// The worker closes: the task stays, and its next run reports the job lost.
			context.abortSignal?.throwIfAborted();
			if (job.stopped) await job.stop();
			// A deadline ends the whole job, as a stop does. Any other end leaves what it left, and says so.
			job.left = (await (job.stopped || job.timedOut ? sweep : scan)(env, job.marker)).processes;
			const told = job.end(outcome) || job.stopped;
			await runtime.commit(async (tx) => {
				const row = job.row(runtime.now());
				const output = lastPart(row.output, KEPT_BYTES);
				const truncated = row.truncated || output.length < row.output.length;
				if (job.handed || job.left.length > 0)
					await keepRow(tx, job.conversation, job.id, { ...row, output, truncated });
				if (job.handed && !told) await post(tx, endText(job.id, row));
				return DONE;
			}, context);
		} finally {
			checkIns.end();
			unwatch();
		}
	};

	return defineTask<JobInput, JobState, null>({
		name: backgroundBash.id("job"),
		version: 1,
		initial: () => ({ phase: "run" }),
		phases: {
			run: async (task, runtime, context) => {
				const { input } = task;
				const job = jobs.get(input.id);
				if (job === undefined || job.started)
					return lost(input, runtime, await sender(archived, runtime, context), context);
				job.started = true;
				try {
					await run(job, input, runtime, context);
				} catch (error) {
					// Whoever waits hears it, also when the worker closes.
					if (job.outcome === undefined) job.end({ ok: false, error });
					throw error;
				} finally {
					jobs.delete(job.id);
				}
			},
		},
		abort: async (task, runtime, context) => {
			const env = await runtime.env(context).catch(() => undefined);
			if (env !== undefined) await sweep(env, task.input.marker);
			await runtime.commit(async (tx) => {
				await closeRow(tx, runtime, task.input.id, "stopped", []);
				return { status: "terminal", outcome: { status: "aborted" } };
			}, context);
		},
	});
}

const DONE = { status: "terminal", outcome: { status: "completed", result: null } } as const;

/** Ends a job a restart interrupted. One that was never handed back is quiet: its call says it was interrupted. */
async function lost(
	input: JobInput,
	runtime: JobRuntime,
	post: (tx: Tx, text: string) => Promise<void>,
	context: Context,
): Promise<void> {
	const env = await runtime.env(context).catch(() => undefined);
	const found = env === undefined ? undefined : await sweep(env, input.marker);
	const left = found?.supported ? found.processes : ["unknown: they could not be looked for"];
	await runtime.commit(async (tx) => {
		const row = await closeRow(tx, runtime, input.id, "lost", left);
		if (row !== undefined) await post(tx, endText(input.id, row));
		return DONE;
	}, context);
}

/** Marks a running row ended as `status`; the row, if there was one. */
export async function closeRow(
	tx: Tx,
	runtime: Pick<Runtime, "conversationId" | "now">,
	id: string,
	status: "stopped" | "lost",
	left: readonly string[],
): Promise<JobRow | undefined> {
	const row = (await tx.doc(JobsDoc, runtime.conversationId)).jobs[id];
	if (row === undefined || row.status !== "running") return undefined;
	row.status = status;
	row.endedAt = runtime.now();
	if (left.length > 0) row.left = [...left];
	return row;
}

/** Calls `due` at each check-in of a job that started at `startedAt`; `at` moves the next one, `end` ends them. */
export function checkInTimer(
	startedAt: number,
	runtime: Runtime,
	due: () => Promise<void>,
): { readonly at: (time: number) => void; readonly end: () => void } {
	const times = checkInsMs();
	let disarm: (() => void) | undefined;
	let over = false;
	let planned = startedAt;
	const at = (time: number) => {
		planned = time;
		disarm?.();
		if (!over) disarm = runtime.setTimer(come, Math.max(0, time - runtime.now()));
	};
	const next = () => {
		// A timer may come a millisecond early: the check-in it came for is not planned again.
		const ran = Math.max(runtime.now(), planned) - startedAt;
		const listed = times.find((time) => time > ran);
		at(listed === undefined ? runtime.now() + times.at(-1)! : startedAt + listed);
	};
	const come = () => {
		next();
		due().catch((error) => {
			if (!over) runtime.report(error);
		});
	};
	next();
	return {
		at,
		end: () => {
			over = true;
			disarm?.();
		},
	};
}

/** An error's message. */
export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
