// What was there when a conversation's open turn began (`Stretch`), and what changed since (`changesOf`). It holds the
// state of each git repository a call was made in, of each folder outside one (`folder-look.ts`) and of each file a call
// named, for the conversation's own calls and its subagents'. Turns lie end to end while subagents work on: the state
// one ends at is the next one's start.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Difference,
	differences,
	keepLook,
	keptLook,
	LISTED_MAX,
	type Look,
	lookThrough,
	passes,
	stampOf,
} from "./folder-look.ts";
import type { ChangedFile, Missed } from "./own.ts";
import { changesSince, dropSnapshot, keptWithin, type Snapshot } from "./snapshot.ts";
import {
	changeOf,
	FILE_MAX,
	FILES_MAX,
	type Held,
	heldAt,
	isIn,
	newWith,
	pathFrom,
	realPath,
	sameHeld,
	type Touched,
} from "./touched.ts";

/** A repository's state, taken when `files` of the stretch's files were kept already: what these held is older. */
export type Kept = { readonly at: LocationInput; readonly snapshot: Snapshot; readonly files: number };

/** What folder `root` held, kept on its machine in `folder`. */
export type KeptFolder = { readonly at: LocationInput; readonly root: string; readonly folder: string };

export type Stretch = {
	repositories: Kept[];
	/** Those calls were made in where git does not answer; none in one kept before 0.3.0, nor `missed`. */
	folders?: KeptFolder[];
	missed?: Missed[];
	/**
	 * What the files that calls named held before, each with the place its call was made from, and its size and time then
	 * (`null`: there was none).
	 */
	files: (Touched & { at: LocationInput; stamp?: string | null })[];
	/** The subagents that made calls in it. */
	by: ConversationId[];
};

/** A looked through folder's state before and now, and what differs. */
type Compared = {
	readonly kept: KeptFolder;
	readonly was: Look;
	readonly is: Look;
	readonly found: readonly Difference[];
};

/** How often the files are read again while a call under way writes to them. */
const TRIES = 3;
/** Files asked of at once. */
const AT_ONCE = 16;

/**
 * The files changed since `stretch` began, each once, and the stretch that begins here. Names count from the
 * repository around `home`, else from `home`; a file elsewhere has its whole path. `busy`: calls may be under way.
 */
export async function changesOf(
	open: OpenHarness,
	stretch: Stretch,
	home: LocationInput | undefined,
	busy: boolean,
	context: Context,
): Promise<{ readonly files: ChangedFile[]; readonly missed: Missed[]; readonly next: Stretch }> {
	const base = await folderOf(open, stretch, home, context);
	const nameOf = (at: LocationInput, path: string) => pathFrom(at.machine === home?.machine ? base : undefined, path);
	let held = await heldNow(open, stretch, context);
	let missed: Missed[] = [];
	const now = async () => {
		missed = [...(stretch.missed ?? [])];
		return {
			repositories: await repositoriesNow(open, stretch, missed, context),
			folders: await foldersNow(open, stretch, missed, context),
		};
	};
	let after = await now();
	// Files and repositories are read one after the other: a write in between would be in one of them only.
	for (let tries = 1; busy && tries < TRIES; tries++) {
		const again = await heldNow(open, stretch, context);
		if (again.every((now, at) => sameOrNone(now, held[at]))) break;
		held = again;
		after = await now();
	}
	const found = new Map<string, ChangedFile>();
	/** Where each is, as `keyOf` has no way back. */
	const places = new Map<string, { readonly at: LocationInput; readonly path: string }>();
	const looked = new Set<string>();
	const room = { left: FILES_MAX };
	for (const { kept, found: differing } of after.folders) {
		const env = await open.env(kept.at, context);
		for (const { path: below, status, stamp } of differing.slice(0, LISTED_MAX)) {
			const path = pathFrom(undefined, `${kept.root.replace(/[/\\]$/, "")}/${below}`);
			const key = keyOf(kept.at, path);
			// The older of two looks at a file tells.
			if (found.has(key)) continue;
			const name = nameOf(kept.at, path);
			const file = { path: name, previous: null, status, added: 0, removed: 0, patch: "", cut: false, unseen: true };
			// All of a new file is new, so its text now is its diff.
			const size = Number.parseInt(stamp ?? "0", 10);
			const read = status === "added" && env !== undefined && size <= room.left;
			if (read) room.left -= Math.min(size, FILE_MAX);
			found.set(key, read ? newWith(file, await heldAt(env, path, FILE_MAX, context)) : file);
			places.set(key, { at: kept.at, path });
			looked.add(key);
		}
		if (differing.length > LISTED_MAX) missed.push({ why: "many", folder: kept.root, count: differing.length });
	}
	const moved = new Set<string>();
	for (const { at, snapshot, files } of after.repositories) {
		const whole = (path: string) => pathFrom(undefined, `${snapshot.root}/${path}`);
		for (const file of files) {
			const previous = file.previous === null ? null : whole(file.previous);
			if (previous !== null) moved.add(keyOf(at, previous));
			const path = whole(file.path);
			const named = { path: nameOf(at, path), previous: previous === null ? null : nameOf(at, previous) };
			found.set(keyOf(at, path), { ...file, ...named });
			places.set(keyOf(at, path), { at, path });
			looked.delete(keyOf(at, path));
		}
	}
	for (const [index, { path, was, at, stamp }] of stretch.files.entries()) {
		const key = keyOf(at, pathFrom(undefined, path));
		const is = held[index];
		if (is === undefined || moved.has(key)) continue;
		places.set(key, { at, path });
		const look = after.folders.find(({ kept }) => kept.at.machine === at.machine && passes(kept.root, path));
		const first = look?.was.files.get(pathFrom(look.kept.root, path)) ?? null;
		// Something changed it between the look at its folder and the first call that named it.
		if (look !== undefined && stamp !== undefined && stamp !== first && (looked.has(key) || !found.has(key))) {
			const seen = found.get(key);
			const change = changeOf(nameOf(at, path), was, is);
			if (seen?.status === "added") found.set(key, newWith(seen, is));
			else if (seen !== undefined && change !== undefined) found.set(key, { ...change, status: seen.status });
			continue;
		}
		const inGit = found.get(key);
		// Git's word stands, but where the file was kept before the repository's state was.
		const older = stretch.repositories.some(
			(kept) => kept.at.machine === at.machine && isIn(kept.snapshot.root, path) && index < kept.files,
		);
		if (inGit !== undefined && !looked.has(key) && (!older || inGit.previous !== null)) continue;
		const change = changeOf(nameOf(at, path), was, is);
		if (change === undefined) found.delete(key);
		else found.set(key, change);
	}
	const files = [...found].map(([key, file]) => ({ file, place: places.get(key)! }));
	const placed: ChangedFile[] = [];
	while (files.length > 0)
		placed.push(...(await Promise.all(files.splice(0, AT_ONCE).map((one) => withPlace(open, one, context)))));
	const next: Stretch = {
		repositories: after.repositories.map(({ at, snapshot }) => ({ at, snapshot, files: 0 })),
		folders: [],
		missed: missed.filter(({ why }) => why !== "many"),
		files: stretch.files.map((file, index) => ({ ...file, was: held[index] ?? file.was })),
		by: stretch.by,
	};
	if (!busy) return { files: keptWithin(placed), missed: distinct(missed), next };
	for (const { kept, is } of after.folders) {
		const env = await open.env(kept.at, context);
		const folder = env === undefined ? undefined : await keepLook(env, is, context);
		if (folder !== undefined) next.folders!.push({ ...kept, folder });
	}
	// The same moment for both: held was read before the look and is the same after it.
	next.files = next.files.map((file) => {
		const look = after.folders.find(
			({ kept }) => kept.at.machine === file.at.machine && passes(kept.root, file.path),
		);
		const { stamp: _stamp, ...rest } = file;
		return look === undefined
			? rest
			: { ...rest, stamp: look.is.files.get(pathFrom(look.kept.root, file.path)) ?? null };
	});
	return { files: keptWithin(placed), missed: distinct(missed), next };
}

/** Each of `missed` once. */
function distinct(missed: readonly Missed[]): Missed[] {
	return [...new Map(missed.map((one) => [`${one.why} ${one.folder}`, one])).values()];
}

/** `file` with where it is, and its size and time there now. */
async function withPlace(
	open: OpenHarness,
	{ file, place: { at, path } }: { readonly file: ChangedFile; readonly place: { at: LocationInput; path: string } },
	context: Context,
): Promise<ChangedFile> {
	if (file.status === "deleted") return file;
	const info = await (await open.env(at, context))?.fileInfo(path, context);
	const stamp = info?.ok === true ? stampOf(info.value.size, info.value.mtimeMs) : null;
	return { ...file, place: { machine: at.machine, path, stamp } };
}

/** Removes what `stretch` keeps on disk and `next` does not. */
export async function drop(open: OpenHarness, stretch: Stretch, next: Stretch, context: Context): Promise<void> {
	const on = new Set(foldersOf(next).map(({ folder }) => folder));
	for (const { at, folder } of foldersOf(stretch)) {
		const env = on.has(folder) ? undefined : await open.env(at, context);
		if (env !== undefined) await dropSnapshot(env, { folder }, context);
	}
}

/** The folders of its own that a stretch has on disk. */
function foldersOf({ repositories, folders = [] }: Stretch) {
	return [...repositories.map(({ at, snapshot }) => ({ at, folder: snapshot.folder })), ...folders];
}

/** The folder names count from: the innermost of the repositories around `home`, else its own. */
async function folderOf(
	open: OpenHarness,
	{ repositories }: Stretch,
	home: LocationInput | undefined,
	context: Context,
): Promise<string | undefined> {
	const env = home === undefined ? undefined : await open.env(home, context);
	if (home === undefined || env === undefined) return undefined;
	const folder = await realPath(env, home.folder, context);
	if (folder === undefined) return undefined;
	const around = repositories
		.filter(({ at, snapshot }) => at.machine === home.machine && isIn(snapshot.root, folder))
		.map(({ snapshot }) => snapshot.root);
	return around.sort((one, other) => other.length - one.length)[0] ?? folder;
}

/** What each of the files holds now; none for one that can't be read. */
async function heldNow(open: OpenHarness, { files }: Stretch, context: Context): Promise<(Held | undefined)[]> {
	const held: (Held | undefined)[] = [];
	for (const { at, path, was } of files) {
		const env = await open.env(at, context);
		// One kept without its text is compared without: there may only have been no room for it.
		const max = was.kind === "long" ? -1 : FILE_MAX;
		held.push(env === undefined ? undefined : await heldAt(env, path, max, context));
	}
	return held;
}

/** Each repository's state now and its changed files, by their paths in it; `missed` gets those where git fails. */
async function repositoriesNow(open: OpenHarness, { repositories }: Stretch, missed: Missed[], context: Context) {
	const now: { readonly at: LocationInput; readonly snapshot: Snapshot; readonly files: ChangedFile[] }[] = [];
	for (const { at, snapshot } of repositories) {
		const env = await open.env(at, context);
		const since = env === undefined ? undefined : await changesSince(env, snapshot, context);
		if (since !== undefined) now.push({ at, snapshot: since.now, files: since.files });
		else missed.push({ why: "git", folder: snapshot.root, count: 0 });
	}
	return now;
}

/** Each folder's state before and now; `missed` gets those that can't be compared. */
async function foldersNow(
	open: OpenHarness,
	{ folders = [] }: Stretch,
	missed: Missed[],
	context: Context,
): Promise<Compared[]> {
	const now: Compared[] = [];
	for (const kept of folders) {
		const env = await open.env(kept.at, context);
		const was = env === undefined ? undefined : await keptLook(env, kept.folder, context);
		const is = env === undefined ? undefined : await lookThrough(env, kept.root, context);
		if (was !== undefined && is !== undefined && typeof is !== "string")
			now.push({ kept, was, is, found: differences(was, is) });
		else missed.push({ why: typeof is === "string" ? is : "unreadable", folder: kept.root, count: 0 });
	}
	return now;
}

/** A file's one name among all machines'. */
function keyOf({ machine }: LocationInput, path: string): string {
	return `${machine} ${path}`;
}

function sameOrNone(one: Held | undefined, other: Held | undefined): boolean {
	return one === undefined || other === undefined ? one === other : sameHeld(one, other);
}
