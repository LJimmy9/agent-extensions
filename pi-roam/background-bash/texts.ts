// What the agent reads about its jobs.

import type { Job, JobRow } from "./job.ts";
import { MAX_WAIT_MS } from "./settings.ts";
import { lastPart } from "./tail.ts";

/** How much of a job's output a message carries, and a wait or a check-in; `read` gives all that is kept. */
const END_BYTES = 16 * 1024;
const TAIL_BYTES = 4 * 1024;

/** What every answer about an unfinished job says: what not to do meanwhile, and what to do. */
const unfinished = (what: "command" | "script"): string =>
	[
		`Not finished: it has not passed or failed yet. Don't merge, report success or build on it before its result has come, don't edit files it is testing or building, and don't run the ${what} again.`,
		"Its result comes to you as a message. With nothing else to do, wait for it with action wait instead of ending your turn (unless it never ends, as a server): a message to you ends the wait. Don't poll with read or short waits.",
	].join("\n");

/** How every check-in begins; `interrupt.ts` tells it from a result by this. */
export const CHECK_IN = "Check-in.";

/** Why a wait ended before the command or script did, where the agent is told: a message, or the longest wait. */
export type Early = "message" | "limit";

const MESSAGE =
	"You got it back early because a message for you came in, which follows. Answer or follow that first; the job goes on meanwhile. (If none follows, it was withdrawn.)";

/** Said once per job: the longest wait passed. It ends nothing, some work rightly takes that long. */
const limitText = (what: "command" | "script"): string =>
	[
		`It goes on in the background. But ${duration(MAX_WAIT_MS)} is long, above all for tests, and often a sign that something is wrong: look at the output so far and find out what takes the time.`,
		`Prefer running only what you need, in parallel, or fixing the slow part; stop this job first then, and don't start the ${what} again unchanged. If it rightly takes long, as some builds do, let it run.`,
	].join("\n");

/** What ends an answer about an unfinished job; `early`: what ended the wait for it. */
export function unfinishedText(what: "command" | "script", early?: Early): string {
	const why = early === "message" ? `${MESSAGE}\n` : early === "limit" ? `${limitText(what)}\n` : "";
	return `${why}${unfinished(what)}`;
}

/** `ms` for reading: `8 s`, `3 min 5 s`, `2 h 10 min`. */
export function duration(ms: number): string {
	const seconds = Math.max(0, Math.round(ms / 1000));
	if (seconds < 60) return `${seconds} s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return seconds % 60 === 0 ? `${minutes} min` : `${minutes} min ${seconds % 60} s`;
	return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The first line of `command`, cut. */
function short(command: string): string {
	const line = command.trim().split("\n")[0]!;
	return line.length > 120 || line.length < command.trim().length ? `${line.slice(0, 120)}…` : line;
}

/** The end of `output` for a text, saying where the rest is. */
function outputPart(id: string, output: string, truncated: boolean, bytes: number, fullOutputPath?: string): string {
	const shown = lastPart(output, bytes);
	if (shown === "") return "No output.";
	const cut = truncated || shown.length < output.length;
	const more = fullOutputPath ?? (shown.length < output.length ? `bash({ job: "${id}", action: "read" })` : undefined);
	return `${cut ? `End of the output${more === undefined ? "" : ` (more: ${more})`}` : "Output"}:\n${shown}`;
}

/** At most eight of `processes`, one a line. */
function processLines(processes: readonly string[]): string {
	const lines = processes.slice(0, 8).map((line) => `  ${line.length > 160 ? `${line.slice(0, 160)}…` : line}`);
	if (processes.length > 8) lines.push(`  and ${processes.length - 8} more`);
	return lines.join("\n");
}

/** What a finished command left running. */
export function leftText(id: string, left: readonly string[]): string {
	return `Processes it started are still running. End them with bash({ job: "${id}", action: "stop" }) if they aren't wanted:\n${processLines(left)}`;
}

/** What follows the output of a command that is handed back. */
export function handBackText(id: string, ranMs: number, early?: Early): string {
	return [
		`[Job ${id} is still running after ${duration(ranMs)}. ${unfinishedText("command", early)}`,
		`bash({ job: "${id}", action }) with action wait, read, stop or checkin controls it.]`,
	].join("\n");
}

/** What a stop came to. */
export function stoppedText(id: string, found: { supported: boolean; processes: readonly string[] }): string {
	if (found.processes.length > 0)
		return `Some of job ${id}'s processes could not be ended:\n${found.processes.join("\n")}`;
	return found.supported
		? `Job ${id} is stopped, and none of its processes is left.`
		: `Job ${id} is stopped. Processes it detached could not be looked for on this machine.`;
}

/** A call a script waits for; what follows `subject` only for a command. */
export type CallUnderWay = {
	readonly name: string;
	readonly subject: string;
	readonly ranMs?: number;
	readonly output?: string;
	readonly quietMs?: number;
	readonly processes?: readonly string[];
};

function callLines(calls: readonly CallUnderWay[]): string {
	if (calls.length === 0) return "It waits for no call right now.";
	const shown = calls.slice(0, 8).map((call) => {
		const ran = call.ranMs === undefined ? "" : `, for ${duration(call.ranMs)}`;
		const output = call.output ?? "";
		return [
			`- ${call.name}${ran}: ${short(call.subject)}`,
			...(call.processes?.length ? [`Live processes:\n${processLines(call.processes)}`] : []),
			...(output === "" ? [] : [`End of its output, ${duration(call.quietMs!)} ago:\n${lastPart(output, 1024)}`]),
		].join("\n");
	});
	if (calls.length > 8) shown.push(`- and ${calls.length - 8} more`);
	return `Its calls under way:\n${shown.join("\n")}`;
}

/** What a script that is handed back answers. */
export function scriptHandBackText(id: string, ranMs: number, calls: readonly CallUnderWay[], early?: Early): string {
	return [
		`[Job ${id}, this script, is still running after ${duration(ranMs)}. ${unfinishedText("script", early)}`,
		`bash({ job: "${id}", action }) with action wait, read, stop or checkin controls it.]`,
		callLines(calls),
	].join("\n");
}

/** A running script: how long it runs and what it waits for. */
export function scriptStatusText(id: string, row: JobRow, now: number, calls: readonly CallUnderWay[]): string {
	return [
		`Job ${id}, a script, is still running after ${duration(now - row.startedAt)}. Not finished.`,
		`Script: ${short(row.command)}`,
		callLines(calls),
	].join("\n");
}

/** A script's check-in. */
export function scriptCheckInText(id: string, row: JobRow, now: number, calls: readonly CallUnderWay[]): string {
	return [
		`${CHECK_IN} ${scriptStatusText(id, row, now, calls)}`,
		`Is it stuck? Then stop it: bash({ job: "${id}", action: "stop" }). To hear about it later instead, use action "checkin" with wait in seconds.`,
	].join("\n");
}

/** How an ended job ended, in a line. */
function endLine(id: string, row: JobRow): string {
	const ran = duration((row.endedAt ?? row.startedAt) - row.startedAt);
	if (row.status === "lost")
		return `Job ${id} is lost: Pi restarted while it ran. It was not run again, and its result is unknown.`;
	if (row.status === "stopped") return `Job ${id} was stopped after ${ran}.`;
	if (row.script !== undefined) return `Job ${id}, a script, ${row.failed ? "failed" : "finished"} after ${ran}.`;
	if (row.error !== undefined) return `Job ${id} failed after ${ran}: ${row.error}`;
	return `Job ${id} finished with exit code ${row.exitCode} after ${ran}.`;
}

/** An ended job for its agent; `bytes`: how much of its output. */
export function endText(id: string, row: JobRow, bytes = END_BYTES): string {
	const left = row.left ?? [];
	return [
		endLine(id, row),
		`${row.script === undefined ? "Command" : "Script"}: ${short(row.command)}`,
		...(left.length === 0
			? []
			: [row.status === "finished" ? leftText(id, left) : `Could not be ended:\n${processLines(left)}`]),
		outputPart(id, row.output, row.truncated, bytes, row.fullOutputPath),
	].join("\n");
}

/** A running job: how long it runs, when it last wrote, its live processes when looked up, its output's end. */
function runningText(job: Job, now: number, processes: readonly string[] | undefined, bytes: number): string {
	const { text, truncated } = job.tail.read();
	return [
		`Job ${job.id} is still running after ${duration(now - job.startedAt)}; ${
			text === "" ? "it wrote nothing yet" : `its last output was ${duration(now - job.lastOutputAt)} ago`
		}.`,
		`Command: ${short(job.command)}`,
		...(processes === undefined || processes.length === 0 ? [] : [`Live processes:\n${processLines(processes)}`]),
		outputPart(job.id, text, truncated, bytes),
	].join("\n");
}

/** A check-in. */
export function checkInText(job: Job, now: number, processes: readonly string[]): string {
	return [
		`${CHECK_IN} ${runningText(job, now, processes, TAIL_BYTES)}`,
		`Is it stuck, or is its result already in the output? Then stop it: bash({ job: "${job.id}", action: "stop" }). To hear about it later instead, use action "checkin" with wait in seconds.`,
	].join("\n");
}

/** What `read` (all that is kept) and a `wait` that ended before the job (`early`: why) answer about a running job. */
export function statusText(job: Job, now: number, all: boolean, early?: Early): string {
	const text = runningText(job, now, undefined, all ? Number.POSITIVE_INFINITY : TAIL_BYTES);
	return `${text}\n${unfinishedText("command", early)}`;
}

/** A job's line in the list. */
export function listLine(id: string, row: JobRow, now: number): string {
	const state = row.status === "running" ? `running for ${duration(now - row.startedAt)}` : endLine(id, row);
	const left = row.left === undefined ? "" : ` ${row.left.length} processes left running.`;
	return row.status === "running"
		? `Job ${id} ${state}: ${short(row.command)}`
		: `${state}${left} ${short(row.command)}`;
}
