// What a folder that git does not answer for holds (`lookThrough`): each file's size and time, and so what changed
// between two looks (`differences`). It opens no file, so it can't tell what changed in one. It is bounded: past
// `ENTRIES_MAX` or `TIME_MAX`, in a home folder and above one it answers why it saw nothing instead. The first look of a
// turn is kept in a file of its own on that machine (`keepLook`), as git's state is.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { Missed } from "./own.ts";
import { type FilesEnv, isIn, pathFrom, realPath } from "./touched.ts";

/** The parts of an environment a look needs. */
export type LookEnv = FilesEnv &
	Pick<ExecutionEnv, "exec" | "openDirReader" | "createTempDir" | "writeFile" | "readTextFile" | "remove">;

/** The files below a folder by their paths in it, each by its size and time; `unread`: the folders in it not read. */
export type Look = { readonly files: ReadonlyMap<string, string>; readonly unread: readonly string[] };

/** A file that differs between two looks, and its size and time in the later one. */
export type Difference = {
	readonly path: string;
	readonly status: "added" | "modified" | "deleted";
	readonly stamp: string | null;
};

export type Limits = { readonly entries: number; readonly ms: number };

/** The most files and folders a look counts, and how long one may take. */
export const ENTRIES_MAX = 20_000;
export const TIME_MAX = 2000;
/** The most of a folder's changed files that are listed. */
export const LISTED_MAX = 1000;

/** Folders read at once, and the entries asked of one at a time. */
const AT_ONCE = 16;
const PAGE = 1000;

/** Folders nobody reviews: what tools fetch, and keep for themselves. */
const SKIPPED: ReadonlySet<string> = new Set([
	".git",
	".hg",
	".svn",
	".jj",
	"node_modules",
	"bower_components",
	".pnpm-store",
	".yarn",
	".venv",
	"venv",
	"__pycache__",
	".pytest_cache",
	".mypy_cache",
	".ruff_cache",
	".tox",
	".cache",
	".parcel-cache",
	".turbo",
	".next",
	".nuxt",
	".svelte-kit",
	".gradle",
	".terraform",
	".Trash",
]);
/** What this plugin itself keeps in the machine's folder for such. */
const OWN = /^turn-review-\w{6}$/;
const SKIPPED_FILES: ReadonlySet<string> = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

/** What `folder` (a real path) holds now, or why that is not known. */
export async function lookThrough(
	env: LookEnv,
	folder: string,
	context: Context,
	{ entries: most, ms }: Limits = { entries: ENTRIES_MAX, ms: TIME_MAX },
): Promise<Look | Missed["why"]> {
	if (await isWide(env, folder, context)) return "home";
	const time = AbortSignal.timeout(ms);
	const within = withAbortSignal(time, context);
	const files = new Map<string, string>();
	const unread: string[] = [];
	const waiting = [""];
	let entries = 0;
	let missed: Missed["why"] | undefined;
	const read = async (below: string) => {
		const opened = await env.openDirReader(below === "" ? folder : `${folder}/${below}`, within);
		// Gone since its folder was read.
		if (!opened.ok) return void ((below === "" || opened.error.code !== "not_found") && unread.push(below));
		try {
			for (let done = false; !done && missed === undefined; ) {
				const page = await opened.value.next(PAGE, within);
				if (!page.ok) return void unread.push(below);
				done = page.value.done;
				entries += page.value.entries.length;
				if (entries > most) missed = "entries";
				for (const { name, kind, size, mtimeMs } of page.value.entries) {
					const path = below === "" ? name : `${below}/${name}`;
					if (kind === "directory" && !isSkipped(name)) waiting.push(path);
					else if (kind === "file" && !SKIPPED_FILES.has(name)) files.set(path, stampOf(size, mtimeMs));
				}
			}
		} finally {
			await opened.value.close(context);
		}
	};
	while (waiting.length > 0 && missed === undefined && !time.aborted)
		await Promise.all(waiting.splice(0, AT_ONCE).map(read));
	if (missed !== undefined) return missed;
	if (time.aborted) return "time";
	return unread.includes("") ? "unreadable" : { files, unread };
}

/** The files that differ from look `was` to look `is`, by their paths. */
export function differences(was: Look, is: Look): Difference[] {
	// What was not read once is not known to have come or gone.
	const unread = [...was.unread, ...is.unread];
	const known = (path: string) => !unread.some((folder) => isIn(folder, path));
	const found: Difference[] = [];
	for (const [path, stamp] of is.files) {
		const before = was.files.get(path);
		if (before === stamp || !known(path)) continue;
		found.push({ path, status: before === undefined ? "added" : "modified", stamp });
	}
	for (const path of was.files.keys())
		if (!is.files.has(path) && known(path)) found.push({ path, status: "deleted", stamp: null });
	return found.sort((one, other) => (one.path < other.path ? -1 : 1));
}

/** Whether a look through `outer` passes through `inner`, a folder in it (real paths). */
export function passes(outer: string, inner: string): boolean {
	if (!isIn(outer, inner)) return false;
	return !pathFrom(outer, `${inner}/`).split("/").some(isSkipped);
}

function isSkipped(name: string): boolean {
	return SKIPPED.has(name) || OWN.test(name);
}

/** A file by its size and time, in whole milliseconds as Pi's Files tell it. */
export function stampOf(size: number, mtimeMs: number): string {
	return `${size} ${Math.max(0, Math.floor(mtimeMs))}`;
}

/** Keeps `look` on its machine, in a folder of its own that it answers. */
export async function keepLook(env: LookEnv, look: Look, context: Context): Promise<string | undefined> {
	const made = await env.createTempDir("turn-review-", context);
	if (!made.ok) return undefined;
	const text = JSON.stringify({ files: [...look.files], unread: look.unread });
	const written = await env.writeFile(`${made.value}/${LOOK}`, text, context);
	if (written.ok) return made.value;
	await env.remove(made.value, { recursive: true, force: true }, context);
	return undefined;
}

/** The look kept in `folder`; none where it is gone. */
export async function keptLook(env: LookEnv, folder: string, context: Context): Promise<Look | undefined> {
	const read = await env.readTextFile(`${folder}/${LOOK}`, context);
	if (!read.ok) return undefined;
	const { files, unread } = JSON.parse(read.value) as { files: [string, string][]; unread: string[] };
	return { files: new Map(files), unread };
}

const LOOK = "look.json";

/** The root of a system or a drive, the homes' folder, and a home by where systems put one. */
const WIDE = /^(?:\/|\/root|\/(?:home|Users)(?:\/[^/]+)?|[a-z]:(?:\/(?:Users(?:\/[^/]+)?)?)?)$/i;

/** Whether `folder` is a home folder or holds one, the root of all files too: never looked through. */
async function isWide(env: LookEnv, folder: string, context: Context): Promise<boolean> {
	if (WIDE.test(pathFrom(undefined, folder))) return true;
	let out = "";
	const onOutput = (text: string) => {
		out += text;
	};
	// None on Windows, whose homes the pattern tells.
	const asked = await env.exec(["printenv", "HOME"], { timeout: TIME_MAX, onOutput }, context);
	const home = asked.ok && asked.value.exitCode === 0 ? out.replace(/\r?\n$/, "") : "";
	const real = home === "" ? undefined : await realPath(env, home, context);
	return real !== undefined && isIn(folder, real);
}
