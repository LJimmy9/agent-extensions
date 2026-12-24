// A folder's state as a git tree, and what changed between two (`takeSnapshot`, `changesSince`). The repository is only
// read: the index is a copy and the new objects go into a folder of their own, which finds the rest in the repository.
// What git ignores is left out. No program that a repository names for itself is started (`GIT`, `settingsOf`), as a
// folder from somebody else can bring its configuration along. The user's own filters run; where one fails, git reads the
// files as they are.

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
 * and in `run` the one that fetches missing objects. What reads files also needs `settingsOf`, and none may look into a
 * submodule, which has a configuration of its own (`linksIn`).
 */
const GIT = ["git", "--no-pager", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];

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
	const tree = await treeOf(env, { root, objects, folder: own }, context, true);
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
			[
				...GIT,
				"diff-tree",
				"-r",
				"-M",
				"--no-ext-diff",
				"--no-textconv",
				"--submodule=short",
				...how,
				before.tree,
				after,
			],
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

/** What Git LFS has git keep of a file: a few lines about it, which are no text of its. */
const POINTER = /^[ +-]version https:\/\/git-lfs\.github\.com\/spec\/v1$/m;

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
		const patch = POINTER.test(text) ? `${text.slice(0, text.search(/^@@/m))}Binary files differ\n` : text;
		files.push({ path, previous, status, ...counted(patch), patch, cut: false });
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

/**
 * The tree of the repository's files now, written with the snapshot's own index and objects. A `first` one reads the
 * files anew whose filter is the repository's own: the index has them as that filter made them, and later ones as they are.
 */
async function treeOf(
	env: SnapshotEnv,
	at: Omit<Snapshot, "tree">,
	context: Context,
	first = false,
): Promise<string | undefined> {
	const settings = await settingsOf(env, at.root, context);
	if (settings === undefined) return undefined;
	const git = (set: Settings, ...command: string[]) => {
		const given = configured(set);
		return run(env, at.root, [...GIT, ...given.options, ...command], { ...given.env, ...own(at) }, context);
	};
	const add = async (set: Settings): Promise<string | undefined> => {
		const links = await linksIn(env, at, context);
		if (links === undefined) return undefined;
		const but = links.map((path) => `:(top,exclude,literal)${path}`);
		if ((await git(set, "add", "--all", "--", ".", ...but)) === undefined) return undefined;
		// Of a submodule only the commit it is at.
		if (links.length > 0 && (await git(set, "update-index", "--add", "--remove", "--", ...links)) === undefined)
			return undefined;
		return first && settings.reread ? git(set, "add", "--renormalize", "--", ...FILTERED, ...but) : "";
	};
	// It may read files again, and so runs the filters too.
	const write = (set: Settings) => git(set, "write-tree");
	const since = Date.now();
	let added = await add(settings.usual);
	// Git gives up when a file goes while it reads the folder, as a subagent at work makes happen.
	for (let tries = 1; added === undefined && tries < TRIES && Date.now() - since < SOON_MS; tries++)
		added = await add(settings.usual);
	let tree = added === undefined ? undefined : await write(settings.usual);
	// A filter whose program is missing, as Git LFS on a machine without it: git goes without.
	if (tree === undefined && settings.filters && Date.now() - since < TIMEOUT_MS)
		if ((await add(settings.unfiltered)) !== undefined) tree = await write(settings.unfiltered);
	return tree === undefined ? undefined : line(tree);
}

/** The files with a filter, but Git LFS's: what git keeps of those says that they are large, so they are not read. */
const FILTERED = [":(top)", ...["!filter", "-filter", "filter=lfs"].map((has) => `:(top,exclude,attr:${has})`)];

/** Values of git's configuration by their names, over those it has. */
type Settings = ReadonlyMap<string, string>;

/** Whose configuration is the user's own; any other is the repository's, with the files it includes. */
const USERS = new Set(["system", "global", "command"]);
const FILTER = /^filter\..*\.(clean|process|required)$/s;
const HOOK = /^hook\.(.*)\.[^.]*$/s;

/**
 * What git is to be told in repository `root`: `usual`, so that it starts none of the repository's own filters and no
 * hook, but the user's filters as the user set them up; and `unfiltered`, so that it starts no filter at all. `filters`:
 * whether the user has any. `reread`: whether one of the repository's own is off. None where git can't tell, or can't be told: it is not to read files then.
 */
async function settingsOf(
	env: SnapshotEnv,
	root: string,
	context: Context,
): Promise<{ usual: Settings; unfiltered: Settings; filters: boolean; reread: boolean } | undefined> {
	const listed = await run(env, root, [...GIT, "config", "--list", "--show-scope", "-z"], {}, context);
	if (listed === undefined) return undefined;
	const hooks = new Map<string, string>();
	const users = new Map<string, string>();
	// Only what is set is set anew: a filter with an empty `process` ignores its `clean`.
	const theirs = new Set<string>();
	let extended = false;
	const words = listed.split("\0");
	for (let at = 0; at + 1 < words.length; at += 2) {
		const own = USERS.has(words[at]!);
		const entry = words[at + 1]!;
		const end = entry.indexOf("\n");
		const key = end < 0 ? entry : entry.slice(0, end);
		const hook = HOOK.exec(key);
		// One that is no UTF-8 comes changed, so git can't be told of it: it would start the program all the same.
		if ((hook !== null || FILTER.test(key)) && key.includes("\uFFFD")) return undefined;
		if (hook !== null) hooks.set(`hook.${hook[1]}.enabled`, "false");
		// Programs that the user's Git LFS would start for the repository.
		if (!own && key.startsWith("lfs.extension.")) extended = true;
		if (!FILTER.test(key)) continue;
		if (own) users.set(key, end < 0 ? "true" : entry.slice(end + 1));
		else theirs.add(key);
	}
	const none = (key: string) => (key.endsWith(".required") ? "false" : "");
	const usual = new Map([...hooks, ...[...theirs].map((key) => [key, users.get(key) ?? none(key)] as const)]);
	if (extended) for (const key of users.keys()) if (key.startsWith("filter.lfs.")) usual.set(key, none(key));
	return {
		usual,
		unfiltered: new Map([...hooks, ...[...users.keys(), ...theirs].map((key) => [key, none(key)] as const)]),
		filters: users.size > 0,
		reread: [...theirs].some((key) => !key.startsWith("filter.lfs.")),
	};
}

/** `settings` for git's command line: through the environment, as a name can have a `=`, which `-c` takes for its end. */
function configured(settings: Settings): { options: string[]; env: Record<string, string> } {
	const options: string[] = [];
	const env: Record<string, string> = {};
	for (const [name, value] of settings) {
		const variable = `TURN_REVIEW_${options.length}`;
		options.push(`--config-env=${name}=${variable}`);
		env[variable] = value;
	}
	return { options, env };
}

/**
 * The submodules, and other repositories inside, that the snapshot's index has, by their paths. `git add` would start a
 * `git status` in each, which goes by that one's configuration. None where they can't be told, or not named to git.
 */
async function linksIn(env: SnapshotEnv, at: Omit<Snapshot, "tree">, context: Context): Promise<string[] | undefined> {
	// Picked out where git runs, as a large repository's index is a long list. The last line says that all was read.
	const pick = `{ "$@" && echo end; } | sed -n -e '/^160000 /p' -e '$p'`;
	const list = [...GIT, "-c", "core.quotePath=false", "ls-files", "--stage"];
	const found = await run(env, at.root, ["sh", "-c", pick, "sh", ...list], { ...own(at), LC_ALL: "C" }, context);
	const lines = found?.split("\n").slice(0, -1) ?? [];
	if (lines.pop() !== "end") return undefined;
	const paths = lines.map((line) => line.slice(line.indexOf("\t") + 1));
	return paths.some((path) => path.startsWith('"') || path.includes("\uFFFD")) ? undefined : paths;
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
