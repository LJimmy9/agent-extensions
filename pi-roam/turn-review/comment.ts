// What a comment on a file or a call puts into the message box: a line naming it, quoted, and the words. The line is
// for the agent, which looks up the rest itself.

import { lasted, originOf } from "./kinds.ts";
import type { ChangedFile, ScriptCall } from "./own.ts";

/** The most of a call's own line that names it (characters). */
const LINE_MAX = 120;

export function fileReference({ path, previous, status, added, removed }: Omit<ChangedFile, "patch" | "cut">): string {
	const what = status === "renamed" && previous !== null ? `renamed from ${code(previous)}` : status;
	const lines = [added === 0 ? "" : `+${added}`, removed === 0 ? "" : `−${removed}`].filter(Boolean).join(" ");
	const about = [status === "modified" ? "" : what, lines].filter(Boolean).join(", ");
	return about === "" ? code(path) : `${code(path)} (${about})`;
}

/** `line` is what its row shows; `script` the line of the script that made it. */
export function callReference(
	{ name, status, ms }: Pick<ScriptCall, "name" | "status" | "ms">,
	line: string,
	script?: string,
): string {
	const { from, tool } = originOf(name);
	const about = [status === "ok" ? "" : status === "error" ? "failed" : "cancelled", ms === null ? "" : lasted(ms)];
	const after = about.filter(Boolean).join(", ");
	const inside = script === undefined ? "" : `, in the script ${code(short(script))}`;
	const own = line === "" || line === tool ? "" : `: ${code(short(line))}`;
	return `Tool call ${from} ${tool}${own}${inside}${after === "" ? "" : ` (${after})`}`;
}

/** What goes to the draft's end: a paragraph of its own. */
export function commentText(reference: string, words: string, blank: boolean): string {
	return `${blank ? "" : "\n\n"}> ${reference}\n\n${words.trim()}`;
}

function short(line: string): string {
	const flat = line.replace(/\s+/g, " ").trim();
	return flat.length > LINE_MAX ? `${flat.slice(0, LINE_MAX)}…` : flat;
}

/** `text` as a code span, its fence longer than any run of backticks in it. */
function code(text: string): string {
	const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), ([run]) => run.length));
	const fence = "`".repeat(longest + 1);
	const pad = longest === 0 ? "" : " ";
	return `${fence}${pad}${text}${pad}${fence}`;
}
