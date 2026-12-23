// A folder's state as a git tree, and what changed between two (`takeSnapshot`, `changesSince`). The repository is only
// read: the index is a copy and the new objects go into a folder of their own, which finds the rest in the repository.
// What git ignores is left out. No program that a repository names for itself is started, but for its filters (`GIT`).

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { ChangedFile } from "./own.ts";

/** The parts of an environment a snapshot needs. */
export type SnapshotEnv = Pick<ExecutionEnv, "exec" | "createTempDir" | "createDir" | "remove">;

/** The state of repository `root`: tree `tree`, its objects and index in `folder`, on top of `objects`. */
export type Snapshot = {
	readonly root: string;
	readonly objects: string;
	readonly folder: string;
	readonly tree: string;
};

const TIMEOUT_MS = 10_000;
/** How often git reads the folder where it fails, unless that took long. */
const TRIES = 3;
const SOON_MS = 2000;
const OUTPUT_MAX = 16 * 1024 * 1024;
/** What is kept of one file's diff, and of all of a turn's (characters). */
const PATCH_MAX = 200_000;
const PATCHES_MAX = 1_000_000;

/**
 * git without the programs a repository can name for itself: its file watcher and its hooks (writing an index runs one),
 * and in `run` the one that fetches missing objects. Filters have to run, as a file's content is what they make of it.
 */
const GIT = ["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];

/** The repository around `folder`; none outside one. */
export async function repositoryOf(env: SnapshotEnv, folder: string, context: Context): Promise<string | undefined> {
	const found = await run(env, folder, [...GIT, "rev-parse", "--show-toplevel"], {}, context);
	return found === undefined ? undefined : line(found);
}

/** The state of repository `root` now; none where git fails or takes too long. */
export async function takeSnapshot(env: SnapshotEnv, root: string, context: Context): Promise<Snapshot | undefined> {
	const places = await run(
		env,
		root,
		[...GIT, "rev-parse", "--path-format=absolute", "--git-path", "objects", "--git-path", "index"],
		{},
		context,
	);
	const [objects, index] = places?.split(/\r?\n/) ?? [];
	if (objects === undefined || index === undefined) return undefined;
	const made = await env.createTempDir("turn-review-", context);
	if (!made.ok) return undefined;
	const own = made.value;
	if (!(await env.createDir(`${own}/objects`, { recursive: true }, context)).ok) return undefined;
	// With its times, which git tells an edit within the index's own second by. A repository may have none yet.
	await run(env, root, ["cp", "-p", index, `${own}/index`], {}, context);
	const tree = await treeOf(env, { root, objects, folder: own }, context);
	if (tree !== undefined) return { root, objects, folder: own, tree };
	await dropSnapshot(env, { folder: own }, context);
	return undefined;
}

/** The files changed in the repository since `before`, and its state `now`; none where that can't be told. */
export async function changesSince(
	env: SnapshotEnv,
	before: Snapshot,
	context: Context,
): Promise<{ readonly files: ChangedFile[]; readonly now: Snapshot } | undefined> {
	const after = await treeOf(env, before, context);
	if (after === undefined) return undefined;
	const now = { ...before, tree: after };
	if (after === before.tree) return { files: [], now };
	const diff = (...how: string[]) =>
		run(
			env,
			before.root,
			[...GIT, "diff-tree", "-r", "-M", "--no-ext-diff", "--no-textconv", ...how, before.tree, after],
			own(before),
			context,
		);
	const names = await diff("--name-status", "-z");
	const patch = await diff("-p", "--no-color", "--src-prefix=a/", "--dst-prefix=b/");
	return names === undefined || patch === undefined ? undefined : { files: readChanges(names, patch), now };
}

/** Removes what `takeSnapshot` made. */
export async function dropSnapshot(
	env: SnapshotEnv,
	{ folder }: Pick<Snapshot, "folder">,
	context: Context,
): Promise<void> {
	await env.remove(folder, { recursive: true, force: true }, context);
}

const STATUSES = { A: "added", D: "deleted", R: "renamed" } as const;

/** The files git names in `names` (`--name-status -z`) with their parts of `patch`, which lists them in that order. */
export function readChanges(names: string, patch: string): ChangedFile[] {
	const words = names.split("\0");
	const parts = patch.split(/^(?=diff --git )/m).filter((part) => part.startsWith("diff --git "));
	const files: ChangedFile[] = [];
	let part = 0;
	for (let at = 0; at + 1 < words.length; ) {
		const letter = words[at++]!.charAt(0);
		const previous = letter === "R" ? words[at++]! : null;
		const path = words[at++]!;
		// A file that became a link is two patches: it went, and it came.
		const text = (parts[part++] ?? "") + (letter === "T" ? (parts[part++] ?? "") : "");
		const status = STATUSES[letter as keyof typeof STATUSES] ?? "modified";
		files.push({ path, previous, status, ...counted(text), patch: text, cut: false });
	}
	return keptWithin(files);
}

/** A turn's `files` without the patches too long to keep. */
export function keptWithin(files: readonly ChangedFile[]): ChangedFile[] {
	let kept = 0;
	return files.map((file) => {
		const { length } = file.patch;
		if (length > PATCH_MAX || kept + length > PATCHES_MAX) return { ...file, patch: "", cut: true };
		kept += length;
		return file;
	});
}

/** The lines a patch adds and removes. */
function counted(patch: string): { added: number; removed: number } {
	let added = 0;
	let removed = 0;
	let inside = false;
	for (const line of patch.split("\n")) {
		if (line.startsWith("@@")) inside = true;
		else if (line.startsWith("diff --git ")) inside = false;
		else if (inside && line.startsWith("+")) added++;
		else if (inside && line.startsWith("-")) removed++;
	}
	return { added, removed };
}

/** The tree of the repository's files now, written with the snapshot's own index and objects. */
async function treeOf(env: SnapshotEnv, at: Omit<Snapshot, "tree">, context: Context): Promise<string | undefined> {
	const add = () => run(env, at.root, [...GIT, "add", "--all", "--", "."], own(at), context);
	const since = Date.now();
	let added = await add();
	// Git gives up when a file goes while it reads the folder, as a subagent at work makes happen.
	for (let tries = 1; added === undefined && tries < TRIES && Date.now() - since < SOON_MS; tries++)
		added = await add();
	if (added === undefined) return undefined;
	const tree = await run(env, at.root, [...GIT, "write-tree"], own(at), context);
	return tree === undefined ? undefined : line(tree);
}

function own({ folder, objects }: Pick<Snapshot, "folder" | "objects">): Record<string, string> {
	return {
		GIT_INDEX_FILE: `${folder}/index`,
		GIT_OBJECT_DIRECTORY: `${folder}/objects`,
		GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
	};
}

function line(text: string): string {
	return text.replace(/\r?\n$/, "");
}

/** The output of `command`; none if it fails, takes too long or says more than is kept. */
async function run(
	env: SnapshotEnv,
	cwd: string,
	command: readonly string[],
	extra: Record<string, string>,
	context: Context,
): Promise<string | undefined> {
	let out = "";
	const result = await env.exec(
		command,
		{
			cwd,
			timeout: TIMEOUT_MS,
			env: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", ...extra },
			onOutput: (text, _context, info) => {
				if (info.stream === "stdout" && out.length <= OUTPUT_MAX) out += text;
			},
		},
		context,
	);
	return result.ok && result.value.exitCode === 0 && out.length <= OUTPUT_MAX ? out : undefined;
}
