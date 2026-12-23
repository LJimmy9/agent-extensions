// What was there when a conversation's open turn began (`Stretch`), and what changed since (`changesOf`). It holds the
// state of each git repository a call was made in and of each file a call named, for the conversation's own calls and
// its subagents'. Turns lie end to end while subagents work on: the state one ends at is the next one's start.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ChangedFile } from "./own.ts";
import { changesSince, dropSnapshot, keptWithin, type Snapshot } from "./snapshot.ts";
import { changeOf, FILE_MAX, type Held, heldAt, isIn, pathFrom, realPath, sameHeld, type Touched } from "./touched.ts";

/** A repository's state, taken when `files` of the stretch's files were kept already: what these held is older. */
export type Kept = { readonly at: LocationInput; readonly snapshot: Snapshot; readonly files: number };

export type Stretch = {
	repositories: Kept[];
	/** What the files that calls named held before, each with the place its call was made from. */
	files: (Touched & { at: LocationInput })[];
	/** The subagents that made calls in it. */
	by: ConversationId[];
};

/** How often the files are read again while a call under way writes to them. */
const TRIES = 3;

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
): Promise<{ readonly files: ChangedFile[]; readonly next: Stretch }> {
	const base = await folderOf(open, stretch, home, context);
	const nameOf = (at: LocationInput, path: string) => pathFrom(at.machine === home?.machine ? base : undefined, path);
	let held = await heldNow(open, stretch, context);
	let after = await repositoriesNow(open, stretch, context);
	// Files and repositories are read one after the other: a write in between would be in one of them only.
	for (let tries = 1; busy && tries < TRIES; tries++) {
		const again = await heldNow(open, stretch, context);
		if (again.every((now, at) => sameOrNone(now, held[at]))) break;
		held = again;
		after = await repositoriesNow(open, stretch, context);
	}
	const found = new Map<string, ChangedFile>();
	const moved = new Set<string>();
	for (const { at, snapshot, files } of after) {
		const whole = (path: string) => pathFrom(undefined, `${snapshot.root}/${path}`);
		for (const file of files) {
			const previous = file.previous === null ? null : whole(file.previous);
			if (previous !== null) moved.add(keyOf(at, previous));
			const path = whole(file.path);
			const named = { path: nameOf(at, path), previous: previous === null ? null : nameOf(at, previous) };
			found.set(keyOf(at, path), { ...file, ...named });
		}
	}
	for (const [index, { path, was, at }] of stretch.files.entries()) {
		const key = keyOf(at, pathFrom(undefined, path));
		const is = held[index];
		if (is === undefined || moved.has(key)) continue;
		const inGit = found.get(key);
		// Git's word stands, but where the file was kept before the repository's state was.
		const older = stretch.repositories.some(
			(kept) => kept.at.machine === at.machine && isIn(kept.snapshot.root, path) && index < kept.files,
		);
		if (inGit !== undefined && (!older || inGit.previous !== null)) continue;
		const change = changeOf(nameOf(at, path), was, is);
		if (change === undefined) found.delete(key);
		else found.set(key, change);
	}
	return {
		files: keptWithin([...found.values()]),
		next: {
			repositories: after.map(({ at, snapshot }) => ({ at, snapshot, files: 0 })),
			files: stretch.files.map((file, index) => ({ ...file, was: held[index] ?? file.was })),
			by: stretch.by,
		},
	};
}

/** Removes what the states `kept` take on disk. */
export async function drop(open: OpenHarness, kept: readonly Kept[], context: Context): Promise<void> {
	for (const { at, snapshot } of kept) {
		const env = await open.env(at, context);
		if (env !== undefined) await dropSnapshot(env, snapshot, context);
	}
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

/** Each repository's state now and its changed files, by their paths in it; without those where git fails. */
async function repositoriesNow(open: OpenHarness, { repositories }: Stretch, context: Context) {
	const now: { readonly at: LocationInput; readonly snapshot: Snapshot; readonly files: ChangedFile[] }[] = [];
	for (const { at, snapshot } of repositories) {
		const env = await open.env(at, context);
		const since = env === undefined ? undefined : await changesSince(env, snapshot, context);
		if (since !== undefined) now.push({ at, snapshot: since.now, files: since.files });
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
