// The bash tool with jobs: a command that takes long is handed back as a job, and the same tool controls the job. One
// tool, so an agent that may run bash may always control what it started, whatever its tools allowlist names.

import { type Context, withCancel } from "@earendil-works/pi-roam/v1";
import type {
	TaskId,
	ToolExecutionApi,
	ToolExecutionResult,
	ToolRegistration,
} from "@earendil-works/pi-roam/v1/worker";
import { unlessMessage } from "./interrupt.ts";
import { Job, type JobRow, JobsDoc, jobs, type jobTask, keepRow, startJob } from "./job.ts";
import { changed } from "./live.ts";
import { sweep } from "./processes.ts";
import { callsUnderWay, endedWithin, imagesOf, scriptOf, scripts } from "./script.ts";
import { allowance, MAX_WAIT_MS, QUICK_MS, scriptHandBackMs, type Waited } from "./settings.ts";
import {
	duration,
	type Early,
	endText,
	handBackText,
	leftText,
	listLine,
	reasonOf,
	scriptStatusText,
	short,
	statusText,
	stoppedByMainText,
	stoppedText,
	unfinishedText,
} from "./texts.ts";
import type { Theirs } from "./theirs.ts";

const ACTIONS = ["list", "read", "wait", "stop", "checkin"] as const;

export type Args = {
	readonly command?: string;
	readonly timeout?: number;
	readonly wait?: number;
	readonly background?: boolean;
	readonly reason?: string;
	readonly job?: string;
	readonly action?: (typeof ACTIONS)[number];
};

/** The parts of the base tool's schemas this file extends (JSON Schema objects, as Durable's bash declares them). */
type ObjectSchema = { readonly properties: Readonly<Record<string, object>>; readonly required?: readonly string[] };

const DESCRIPTION = `
You wait for a command at most 30 seconds. That is no deadline: nothing is stopped then. The command runs on, you get its output so far and a job id, and its result comes to you as a message. A message for you ends the wait the same way. \`background: true\` gives you the job id at once: for a server, or to do something else meanwhile. \`timeout\` kills the command and its work is lost: use it only for what may hang, never to stay under 30 seconds (nor \`timeout 25 …\` in the command).
To control a job, call bash with \`action\` and \`job\` instead of \`command\`: \`wait\` (until it ends, or a message or another job's result comes in), \`read\` (its output so far), \`stop\` (ends it and every process it started), \`checkin\` (the next check-in after \`wait\` seconds); \`list\` needs no \`job\`.
A job still running has not passed or finished: don't merge, report success or otherwise build on it before its result has come, and don't edit files it is testing or building. With nothing else to do, wait for the job instead of ending your turn, unless your work doesn't need its result, as with a timer or a server. Don't poll with \`read\`.`;

const PROPERTIES = {
	wait: {
		type: "number",
		minimum: 0,
		description:
			"Seconds to wait before a command, or with action wait a job, is handed back: at most 30 in all for one, or 300 at a time with a reason. With action checkin: when to check in next (default 900)",
	},
	reason: {
		type: "string",
		description:
			"To wait for more than 30 seconds: one sentence why it takes this long and why nothing shorter does. Each such wait needs its own",
	},
	background: { type: "boolean", description: "With command: hand it back at once" },
	job: { type: "string", description: "The job id for action. Not with command" },
	action: {
		type: "string",
		enum: [...ACTIONS],
		description: "What to do with a job. Not with command",
	},
};

/**
 * The base `bash` with jobs; `task`: the job task as this plugin's code installs it; `theirs`: what the
 * main agent sees of its subagents' jobs and does with them.
 */
export function withJobs(base: ToolRegistration, task: ReturnType<typeof jobTask>, theirs: Theirs): ToolRegistration {
	const parameters = base.parameters as ObjectSchema;
	const structured = base.structuredOutputSchema as ObjectSchema | undefined;
	return {
		...base,
		description: base.description + DESCRIPTION,
		parameters: {
			...parameters,
			properties: { ...parameters.properties, ...PROPERTIES },
			required: (parameters.required ?? []).filter((name) => name !== "command"),
		},
		...(structured === undefined
			? {}
			: {
					structuredOutputSchema: {
						...structured,
						properties: {
							...structured.properties,
							job: { type: "string", description: "The job's id, when it was handed back or asked about" },
							running: { type: "boolean", description: "Whether the job still runs" },
						},
						// A running job has no exit code.
						required: (structured.required ?? []).filter((name) => name !== "exitCode"),
					},
				}),
		execute: async (given, api, context) => {
			const args = checked(given as Args);
			if (args.command === undefined) return control(args, theirs, api, context);
			// These are this plugin's: the base gets the rest as it came.
			const { wait, background, reason, job: _job, action: _action, ...rest } = args;
			if (api.env === undefined) return base.execute(rest, api, context);
			return start(base, task, { ...rest, command: args.command }, { wait, background, reason }, api, context);
		},
	};
}

/** `args` with exactly one of a command and a job action, empty strings read as absent; throws saying what is wrong. */
export function checked(args: Args): Args {
	const { command, job, action, ...rest } = args;
	const asks = (job ?? "") !== "" || action !== undefined;
	if ((command ?? "") !== "") {
		if (asks) throw new Error("bash takes either command or a job action (action, with job), not both");
		return { ...rest, command: command! };
	}
	if (!asks) {
		if (command === undefined) throw new Error("bash needs a command, or an action (with job) to control a job");
		return { ...rest, command };
	}
	if (action === undefined) throw new Error(`bash with job needs an action: ${ACTIONS.join(", ")}`);
	if (action !== "list" && (job ?? "") === "") throw new Error(`bash with action ${action} needs job, the job's id`);
	return { ...rest, action, ...((job ?? "") === "" ? {} : { job: job! }) };
}

/** Runs a command as a job and waits for it: its own result when it ends in time, else what hands it back. */
async function start(
	base: ToolRegistration,
	task: ReturnType<typeof jobTask>,
	args: { readonly command: string; readonly timeout?: number },
	how: Pick<Args, "wait" | "background" | "reason">,
	api: ToolExecutionApi,
	context: Context,
): Promise<ToolExecutionResult> {
	context.abortSignal?.throwIfAborted();
	type Caller = { readonly kind?: string; readonly parent?: TaskId } | undefined;
	const caller = (await api.getTask(api.taskId, context))?.input as Caller;
	const script = caller?.kind === "nested";
	// A script is itself handed back after a while, so its command may take as long as it takes. Only the script task
	// (`script.ts`) makes scripts nested calls; one that runs in the model's own call can't wait like that.
	const above = script ? ((await api.getTask(caller!.parent!, context))?.input as Caller) : undefined;
	const inScriptJob = above?.kind === "nested";
	const job = new Job(base, args, api, api.env!, caller?.parent);
	// Only the agent's own jobs: it can't control another conversation's.
	const same = [...jobs.values()].find(
		(each) =>
			each.conversation === job.conversation && each.handed && each.command === job.command && each.cwd === job.cwd,
	);
	if (same !== undefined)
		api.diagnostic({
			severity: "warn",
			code: "already_running",
			message: `The same command is already running in this folder as job ${same.id}, for ${duration(api.now() - same.startedAt)}.`,
		});
	const background = how.background === true;
	job.background = background;
	const reason = reasonOf(how.reason);
	const { ms, asked, missing } = allowance(job, reason, how.wait);
	// On the command's card: people see it there while it runs.
	if (reason !== undefined && !script) api.output(`Takes longer: ${reason}\n`);
	jobs.set(job.id, job);
	changed();
	/** From here on the agent knows it as a job, and its output no longer goes to this call. */
	const handOver = () => {
		// It ended with the message itself: this call still tells its result.
		if (job.outcome !== undefined) return;
		job.handed = true;
		job.call = undefined;
	};
	const longest = inScriptJob ? Number.POSITIVE_INFINITY : scriptHandBackMs();
	const limit = script ? Math.min((how.wait ?? Number.POSITIVE_INFINITY) * 1000, longest) : ms;
	// Waiting starts before the task does, so even the quickest command finds its caller waiting.
	const waiting = withCancel(context);
	const wait = (ctx: Context) => job.wait(limit, ctx, handOver);
	// In a script nothing is handed back to the agent, so its messages end no wait there: they end the script's.
	const ended = background
		? Promise.resolve(false)
		: script
			? wait(waiting.context)
			: unlessMessage(api, QUICK_MS, wait, waiting.context, handOver);
	ended.catch(() => {});
	try {
		await api.commit(async (tx) => {
			if (background) await keepRow(tx, job.conversation, job.id, job.row(api.now()));
			await startJob(tx, task, job);
		}, context);
	} catch (error) {
		jobs.delete(job.id);
		changed();
		waiting.cancel(error);
		throw error;
	}
	if (background) handOver();
	let finished: boolean | "message";
	try {
		finished = await ended;
	} catch (error) {
		// The call was cancelled (a Stop, a script's end): so is its command, as without this plugin.
		void job.stop();
		throw error;
	}
	if (finished === true) {
		if (job.left.length > 0 && !job.stopped)
			api.diagnostic({ severity: "info", code: "processes_left", message: leftText(job.id, job.left) });
		if (job.stoppedBy !== undefined) throw new Error(stoppedByMainText(job.tail.read().text));
		const outcome = job.outcome!;
		if (!outcome.ok) throw outcome.error;
		const value = outcome.value as ToolExecutionResult;
		if (reason === undefined || script || value.output !== undefined) return value;
		// Its own output, without the reason on its card.
		const { text } = job.tail.read();
		return { ...value, output: text === "" ? [] : [{ type: "text", text }] };
	}
	if (!background) await api.commit((tx) => keepRow(tx, job.conversation, job.id, job.row(api.now())), context);
	const { text: output, truncated } = job.tail.read();
	if (!background && !script && reason === undefined) job.unreasoned = Math.min(api.now() - job.startedAt, ms);
	const early = background || script ? undefined : earlyOf(finished, asked, missing);
	const text = handBackText(job.id, api.now() - job.startedAt, job, early, output === "");
	if (!script) job.told = true;
	// A script would take a result for the finished command's: it gets an error, unless it asked for a job.
	if (script && !background) throw new Error(`${text}\nOutput so far:\n${output.slice(-4096)}`);
	return {
		output: [{ type: "text", text: output === "" ? text : `${output}\n\n${text}` }],
		structuredOutput: { output, truncated, job: job.id, running: true },
	};
}

/** What a wait that got no end tells the agent: `came` a message, or its time is up and it is asked how to go on. */
const earlyOf = (came: boolean | "message", asked: boolean, missing: boolean): Early | undefined =>
	came === "message" ? came : missing ? "missing" : asked ? "asked" : undefined;

/**
 * A `wait` action's `wait` for `of`, which runs `command`; answers whether that ended, or what ended the wait. In a
 * script it takes no reason and no message ends it: the script itself is handed back.
 */
async function waitAction(
	api: ToolExecutionApi,
	args: Args,
	command: string,
	of: Waited,
	wait: (ms: number, context: Context) => Promise<boolean>,
	context: Context,
): Promise<boolean | Early> {
	const caller = (await api.getTask(api.taskId, context))?.input as { readonly kind?: string } | undefined;
	if (caller?.kind === "nested")
		return wait(args.wait === undefined ? MAX_WAIT_MS : Math.min(args.wait * 1000, MAX_WAIT_MS), context);
	const reason = reasonOf(args.reason);
	const { ms, asked, missing } = allowance(of, reason, args.wait);
	if (reason !== undefined) {
		changed();
		// On this call's card, which has no command of its own to show.
		api.output(`${short(command)}\nTakes longer: ${reason}`);
	}
	const began = api.now();
	const ended = await unlessMessage(api, 0, (ctx) => wait(ms, ctx), context);
	if (reason === undefined) of.unreasoned = (of.unreasoned ?? 0) + Math.min(api.now() - began, ms);
	return ended === true ? true : (earlyOf(ended, asked, missing) ?? false);
}

/** A job's action. An agent controls its own conversation's jobs; the main agent also reads and stops its subagents'. */
async function control(
	args: Args,
	theirs: Theirs,
	api: ToolExecutionApi,
	context: Context,
): Promise<ToolExecutionResult> {
	const kept = (await api.snapshot(JobsDoc, api.conversationId, context))?.jobs ?? {};
	const now = () => api.now();
	if (args.action === "list") {
		const rows = new Map<string, JobRow>(Object.entries(kept));
		for (const job of jobs.values())
			if (job.conversation === api.conversationId && job.handed) rows.set(job.id, job.row(now()));
		const lines = [...rows]
			.sort(([, a], [, b]) => b.startedAt - a.startedAt)
			.map(([id, row]) => listLine(id, row, now(), (jobs.get(id) ?? scripts.get(id))?.reason));
		const others = await theirs.list(api, context);
		return answer(
			[lines.length === 0 ? "No jobs." : lines.join("\n"), ...(others === undefined ? [] : [others])].join("\n"),
		);
	}
	const id = args.job!;
	const live = jobs.get(id);
	const job = live?.conversation === api.conversationId && live.handed ? live : undefined;
	const row = kept[id];
	if (job === undefined && row === undefined) {
		const done = await theirs.control(args, api, context);
		if (done !== undefined) return done;
		throw new Error(`No job ${id} here. bash({ action: "list" }) shows yours.`);
	}
	if (row?.script !== undefined) return controlScript(id, row, args, api, context);
	/** The answer about an ended job. */
	const over = (at: JobRow, bytes?: number) => answer(endText(id, at, bytes), { job: id, running: false, ...of(at) });
	/** The answer about `job`, still running. */
	const status = (job: Job, all: boolean, early?: Early) =>
		answer(statusText(job, now(), all, job, early), { job: id, running: true, ...of(job.row(now())) });
	switch (args.action) {
		case "read":
			if (job === undefined || job.outcome !== undefined)
				return over(job?.row(now()) ?? row!, Number.POSITIVE_INFINITY);
			return status(job, true);
		case "wait": {
			if (job === undefined) return over(row!);
			const ended = await waitAction(api, args, job.command, job, (ms, ctx) => job.wait(ms, ctx), context);
			// Not asked again whether it ended: an end since then is told by its message.
			if (ended === true) return over(job.row(now()));
			return status(job, false, ended || undefined);
		}
		case "checkin": {
			if (job?.checkInAt === undefined || job.outcome !== undefined) throw new Error(`Job ${id} is not running.`);
			const after = Math.max(1, args.wait ?? 900) * 1000;
			job.checkInAt(now() + after);
			return answer(`The next check-in on job ${id} comes in ${duration(after)}.`, { job: id, running: true });
		}
		default: {
			if (api.env === undefined) throw new Error("There is no machine to stop it on.");
			const { supported, processes } = job === undefined ? await sweep(api.env, row!.marker!) : await job.stop();
			if (job === undefined)
				await api.commit(async (tx) => {
					const at = (await tx.doc(JobsDoc, api.conversationId)).jobs[id];
					if (at === undefined || !supported) return;
					if (processes.length === 0) delete at.left;
					else at.left = [...processes];
				}, context);
			// Its end, so that its last output is there.
			else await job.wait(5000, context);
			const at = job?.row(now()) ?? row!;
			return answer(stoppedText(id, { supported, processes }), { job: id, running: false, ...of(at) });
		}
	}
}

/** An action on a script's job. */
async function controlScript(
	id: string,
	kept: JobRow,
	args: Args,
	api: ToolExecutionApi,
	context: Context,
): Promise<ToolExecutionResult> {
	const { action, wait } = args;
	const task = kept.script!;
	const running = scripts.get(id);
	const fields = (row: JobRow) => ({ job: id, running: row.endedAt === undefined, ...of(row) });
	/** Its result when it ended, else how it goes. */
	const status = async (seen?: JobRow, early?: Early): Promise<ToolExecutionResult> => {
		const row = seen ?? (await api.snapshot(JobsDoc, api.conversationId, context))?.jobs[id] ?? kept;
		if (row.endedAt === undefined) {
			const calls = await callsUnderWay(api, await scriptOf(api, task, context), context);
			return answer(
				`${scriptStatusText(id, row, api.now(), calls)}\n${unfinishedText("script", running ?? {}, early)}`,
				fields(row),
			);
		}
		const { output, ...rest } = answer(endText(id, row, Number.POSITIVE_INFINITY), fields(row));
		const outcome = (await api.getTask(task, context))?.state.outcome;
		return {
			output: [...output!, ...(outcome?.status === "completed" ? imagesOf(outcome.result as never) : [])],
			...rest,
		};
	};
	if (kept.endedAt !== undefined && action !== "checkin") return status();
	switch (action) {
		case "read":
			return status();
		case "wait": {
			let waits = running !== undefined;
			if (waits) running!.waiting++;
			const leave = () => {
				if (waits) running!.waiting--;
				waits = false;
			};
			try {
				const ended = await waitAction(
					api,
					args,
					kept.command,
					running ?? {},
					(ms, ctx) => endedWithin(api, task, ms, ctx),
					context,
				);
				// Read and left in one commit: its end comes before, and is told here, or after, and sends its message.
				const row = await api.commit(async (tx) => {
					const at = (await tx.doc(JobsDoc, api.conversationId)).jobs[id];
					const copy = at === undefined ? kept : (JSON.parse(JSON.stringify(at)) as JobRow);
					leave();
					return copy;
				}, context);
				return await status(row, ended === true || ended === false ? undefined : ended);
			} finally {
				leave();
			}
		}
		case "checkin": {
			if (running === undefined) throw new Error(`Job ${id} is not running.`);
			const after = Math.max(1, wait ?? 900) * 1000;
			running.checkInAt(api.now() + after);
			return answer(`The next check-in on job ${id} comes in ${duration(after)}.`, { job: id, running: true });
		}
		default: {
			if (running === undefined) throw new Error(`Job ${id} is just starting or ending. Try again.`);
			const found = await running.stop();
			await endedWithin(api, task, 5000, context);
			const row = (await api.snapshot(JobsDoc, api.conversationId, context))?.jobs[id] ?? kept;
			return answer(stoppedText(id, found), fields(row));
		}
	}
}

/** A row's part of the structured output. */
export function of(row: JobRow) {
	const { output, truncated, exitCode, fullOutputPath } = row;
	return {
		output,
		truncated,
		...(exitCode === undefined ? {} : { exitCode }),
		...(fullOutputPath === undefined ? {} : { fullOutputPath }),
	};
}

/** An action's result: `text` for the model, `fields` beside the output for a script. */
export function answer(text: string, fields: Record<string, string | number | boolean> = {}): ToolExecutionResult {
	return { output: [{ type: "text", text }], structuredOutput: { output: text, truncated: false, ...fields } };
}
