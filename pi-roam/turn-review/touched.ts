// The files the agent's `edit` and `write` calls name, wherever they are: what each held before the turn's first call on
// it (`heldAt`), and what of it changed by the turn's end (`changeOf`). It reads just those files, so it needs no
// repository and no folder to look through.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { patchOf } from "./line-diff.ts";
import type { ChangedFile } from "./own.ts";

/** The parts of an environment that finding and reading a file needs. */
export type FilesEnv = Pick<
	ExecutionEnv,
	"absolutePath" | "canonicalPath" | "joinPath" | "fileInfo" | "readBinaryFile"
>;

/** What a path held: nothing, a text, or a file whose text is not kept, by its size and time (`stamp`). */
export type Held =
	| { readonly kind: "nothing" }
	| { readonly kind: "text"; readonly text: string }
	| { readonly kind: "binary" | "long"; readonly stamp: string };

/** A file a call named: its real path, and what it held before. */
export type Touched = { readonly path: string; readonly was: Held };

/** The longest file whose text is kept until the turn's end, and all of a turn's (bytes, characters). */
export const FILE_MAX = 1_000_000;
export const FILES_MAX = 8_000_000;
/** Where git, too, looks for the zero byte that makes a file binary. */
const BINARY_WITHIN = 8000;

const TOOLS: ReadonlySet<string> = new Set(["edit", "write"]);

/** The path a call is about to write to, as given; none for the other tools. */
export function writtenBy(call: { readonly name: string; readonly arguments: unknown }): string | undefined {
	if (!TOOLS.has(call.name)) return undefined;
	const path = (call.arguments as { path?: unknown } | null | undefined)?.path;
	return typeof path === "string" ? path : undefined;
}

/** The real path of `path`, one name for a file however it is reached; its folder's, where there is no file yet. */
export async function realPath(env: FilesEnv, path: string, context: Context): Promise<string | undefined> {
	const placed = await env.absolutePath(path, context);
	if (!placed.ok) return undefined;
	const real = await env.canonicalPath(placed.value, context);
	if (real.ok) return real.value;
	if (real.error.code !== "not_found") return undefined;
	const above = await env.joinPath([placed.value, ".."], context);
	if (!above.ok || above.value === placed.value || !placed.value.startsWith(above.value)) return undefined;
	const folder = await realPath(env, above.value, context);
	if (folder === undefined) return undefined;
	const joined = await env.joinPath([folder, placed.value.slice(above.value.length).replace(/^[/\\]/, "")], context);
	return joined.ok ? joined.value : undefined;
}

/** What `path` holds now, its text if that has at most `max` bytes; none where it is no file or can't be read. */
export async function heldAt(env: FilesEnv, path: string, max: number, context: Context): Promise<Held | undefined> {
	const info = await env.fileInfo(path, context);
	if (!info.ok) return info.error.code === "not_found" ? { kind: "nothing" } : undefined;
	const { kind, size, mtimeMs } = info.value;
	if (kind !== "file") return undefined;
	const stamp = `${size} ${mtimeMs}`;
	if (size > max) return { kind: "long", stamp };
	const read = await env.readBinaryFile(path, context);
	if (!read.ok) return undefined;
	if (read.value.subarray(0, BINARY_WITHIN).includes(0)) return { kind: "binary", stamp };
	return { kind: "text", text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(read.value) };
}

/** How `path` changed from `was` to `is`, named `name`; none if it did not. */
export function changeOf(name: string, was: Held, is: Held): ChangedFile | undefined {
	if (sameHeld(was, is)) return undefined;
	const status = was.kind === "nothing" ? "added" : is.kind === "nothing" ? "deleted" : "modified";
	const file = { path: name, previous: null, status, added: 0, removed: 0, patch: "", cut: false } as const;
	if (was.kind === "long" || is.kind === "long") return { ...file, cut: true };
	return { ...file, ...patchOf(name, textOf(was), textOf(is)) };
}

/** A file's text; `null` where there is no file, `undefined` for a binary one. */
function textOf(held: Held): string | null | undefined {
	return held.kind === "text" ? held.text : held.kind === "nothing" ? null : undefined;
}

/** `file`, new, with the text `is` as its patch; as it is where that is not known. */
export function newWith(file: ChangedFile, is: Held | undefined): ChangedFile {
	const { unseen: _unseen, ...known } = file;
	if (is === undefined || is.kind === "nothing") return file;
	return is.kind === "long" ? { ...known, cut: true } : { ...known, ...patchOf(file.path, null, textOf(is)) };
}

/** Whether both are the same, as far as it is known. */
export function sameHeld(was: Held, is: Held): boolean {
	if (was.kind === "text") return is.kind === "text" && was.text === is.text;
	if (was.kind === "nothing") return is.kind === "nothing";
	return is.kind === was.kind && is.stamp === was.stamp;
}

/** `path` as seen from `folder`: the rest of it inside, whole outside. Slashes as git writes them. */
export function pathFrom(folder: string | undefined, path: string): string {
	const whole = slashes(path);
	return folder === undefined || !isIn(folder, path) ? whole : whole.slice(inside(folder).length);
}

/** Whether the real path `path` is `folder` or in it. */
export function isIn(folder: string, path: string): boolean {
	return `${slashes(path)}/`.startsWith(inside(folder));
}

/** What the paths in `folder` begin with. */
function inside(folder: string): string {
	return `${slashes(folder).replace(/\/$/, "")}/`;
}

function slashes(path: string): string {
	return /^(?:[a-z]:|\\)\\/i.test(path) ? path.replaceAll("\\", "/") : path;
}
