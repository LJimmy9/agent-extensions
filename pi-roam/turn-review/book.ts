// What the plugin keeps of a conversation, in Durable's documents: its turns with their counts (`TurnsDoc`), and each
// turn's changed files (`FilesDoc`, by its answer's entry). `TurnBook` writes them: what was there before a turn's calls
// (`StretchDoc`), and at the turn's end the turns that ended and what changed since. A subagent's calls count for its own
// turn and for the one of the conversation that started it. One thing at a time for each conversation, so a turn's
// comparison is over before the next call for it runs, whoever makes that.

import { BACKGROUND_CONTEXT, type Context, reportError } from "@earendil-works/pi-roam/v1";
import { conversationKey, type LocationInput } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineDoc,
	defineDocFamily,
	type EntryId,
	type ExecutionEnv,
	LiveDoc,
	type Observation,
	type Observer,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { keepLook, lookThrough, passes, stampOf } from "./folder-look.ts";
import type { ChangedFile, Missed, Turn, TurnCall } from "./own.ts";
import { turnReviewPlugin } from "./plugin.ts";
import { repositoryOf, takeSnapshot } from "./snapshot.ts";
import { changesOf, drop, type KeptFolder, type Stretch } from "./stretch.ts";
import { FILE_MAX, FILES_MAX, heldAt, realPath, writtenBy } from "./touched.ts";
import { callsIn, type EntryLike, readTurns } from "./turns.ts";

/** A turn as kept, with its first entry. */
type KeptTurn = Turn & { first: number };
type Book = {
	items: KeptTurn[];
	/** The turn still open: its first entry and calls so far, and the newest entry read. */
	open: { first: number; calls: number; failed: number };
	read: number;
};

/** The turns kept: the newest. */
const TURNS_MAX = 500;
const PAGE = 200;

const TurnsDoc = defineDoc<Book>({
	kind: turnReviewPlugin.id("turns"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ items: [], open: { first: 0, calls: 0, failed: 0 }, read: 0 }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 20,
});

const FilesDoc = defineDocFamily<{ files: ChangedFile[] }, null>({
	kind: turnReviewPlugin.id("files"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "current",
	family: true,
	initial: () => ({ files: [] }),
	checkpointWhen: () => true,
});

/** What was there before the open turn's calls. */
const StretchDoc = defineDoc<Stretch>({
	kind: turnReviewPlugin.id("stretch"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ repositories: [], folders: [], missed: [], files: [], by: [] }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 20,
});

/** The turns of the conversations of one session's worker. */
export class TurnBook {
	readonly #harness: () => OpenHarness | undefined;
	readonly #lines = new Map<ConversationId, Promise<unknown>>();
	/** The places, files and subagents each conversation's open turn has, or was tried with: nothing more to keep of. */
	readonly #seen = new Map<ConversationId, Set<string>>();

	constructor(harness: () => OpenHarness | undefined) {
		this.#harness = harness;
	}

	/**
	 * Before `call` of conversation `id` runs: what is there is kept, for its open turn and for that of each conversation
	 * above it. Never fails: the tool runs whatever happens.
	 */
	async before(id: ConversationId, call: Parameters<typeof writtenBy>[0], context: Context): Promise<void> {
		await this.#try(async (open) => {
			const at = await open.location(conversationKey(id), context);
			const env = at === undefined ? undefined : await open.env(at, context);
			if (at === undefined || env === undefined) return;
			const given = writtenBy(call);
			const path = given === undefined ? undefined : await realPath(env, given, context);
			const from = { by: id, at: { machine: at.machine, folder: at.folder }, env, path };
			const all = [id, ...(await above(open, id, context))];
			await Promise.all(all.map((one) => this.#next(one, (open) => this.#keep(open, one, from, context))));
		});
	}

	/** Keeps for conversation `id`'s open turn what a call is about to change, unless the turn has it. */
	async #keep(
		open: OpenHarness,
		id: ConversationId,
		{ by, at, env, path }: { by: ConversationId; at: LocationInput; env: ExecutionEnv; path: string | undefined },
		context: Context,
	): Promise<void> {
		const seen = this.#seen.get(id) ?? new Set();
		this.#seen.set(id, seen);
		const [caller, place, file] = [`by ${by}`, `at ${at.machine} ${at.folder}`, `file ${at.machine} ${path}`];
		if (seen.has(caller) && seen.has(place) && (path === undefined || seen.has(file))) return;
		// A worker that started anew in the middle of a turn goes on with what is kept.
		const kept = await open.durable.snapshot(StretchDoc, id, context);
		const { repositories = [], folders = [], files = [] } = kept ?? {};
		const root = seen.has(place) ? undefined : await repositoryOf(env, at.folder, context);
		const known = repositories.some((one) => one.at.machine === at.machine && one.snapshot.root === root);
		const snapshot = root === undefined || known ? undefined : await takeSnapshot(env, root, context);
		const answered = known || snapshot !== undefined || seen.has(place);
		const looked = answered ? undefined : await look(env, at, root, folders, context);
		const named = path === undefined || files.some((one) => one.path === path && one.at.machine === at.machine);
		const size = files.reduce((sum, { was }) => sum + (was.kind === "text" ? was.text.length : 0), 0);
		const info = named ? undefined : await env.fileInfo(path, context);
		const stamp = info?.ok === true ? stampOf(info.value.size, info.value.mtimeMs) : null;
		const was = named ? undefined : await heldAt(env, path, Math.min(FILE_MAX, FILES_MAX - size), context);
		await open.durable.commit(async (tx) => {
			const doc = await tx.doc(StretchDoc, id);
			if (by !== id && !doc.by.includes(by)) doc.by.push(by);
			if (snapshot !== undefined) doc.repositories.push({ at, snapshot, files: files.length });
			if (was !== undefined && path !== undefined) doc.files.push({ path, was, at, stamp });
			if (looked !== undefined && "why" in looked) doc.missed = [...(doc.missed ?? []), looked];
			else if (looked !== undefined) doc.folders = [...(doc.folders ?? []), looked];
		}, context);
		for (const one of path === undefined ? [caller, place] : [caller, place, file]) seen.add(one);
	}

	/**
	 * A run ended, whose entries start at `first`: the turns it ended are counted, and the newest has what changed since
	 * the one before. While a subagent works on, the next turn starts from what this one saw; else at its first call.
	 */
	async end(id: ConversationId, first: number | undefined): Promise<void> {
		const context = BACKGROUND_CONTEXT;
		await this.#next(id, async (open) => {
			const read = await this.#read(open, id, context);
			const kept = await open.durable.snapshot(TurnsDoc, id, context);
			// A page that opened just now may have read the answer in first.
			const newest = read ?? kept?.items.findLast(({ entry }) => first !== undefined && entry >= first)?.entry;
			// Stopped or failed: the turn goes on until an answer.
			if (newest === undefined) return;
			const stretch = await open.durable.snapshot(StretchDoc, id, context);
			if (stretch === undefined) return;
			this.#seen.delete(id);
			// Asked before anything is read: one that starts after this waits with its first call until this is done.
			const by: ConversationId[] = [];
			for (const one of stretch.by)
				if ((await open.durable.snapshot(LiveDoc, one, context))?.run !== undefined) by.push(one);
			const busy = by.length > 0;
			const { repositories, folders = [], missed: before = [] } = stretch;
			const compared = repositories.length + folders.length + before.length + stretch.files.length > 0;
			const home = await open.location(conversationKey(id), context);
			const { files, missed, next } = await changesOf(open, stretch, home, busy, context);
			await open.durable.commit(async (tx) => {
				const doc = await tx.doc(StretchDoc, id);
				doc.repositories = busy ? next.repositories : [];
				doc.folders = busy ? (next.folders ?? []) : [];
				doc.missed = busy ? (next.missed ?? []) : [];
				doc.files = busy ? next.files : [];
				doc.by = by;
				if (!compared) return;
				if (files.length > 0) (await tx.doc(FilesDoc, id, String(newest), null)).files = files;
				const turn = (await tx.doc(TurnsDoc, id)).items.find((item) => item.entry === newest);
				if (turn === undefined) return;
				turn.files = files.length;
				if (missed.length > 0) turn.missed = missed;
				turn.added = files.reduce((sum, file) => sum + file.added, 0);
				turn.removed = files.reduce((sum, file) => sum + file.removed, 0);
			}, context);
			await drop(open, stretch, busy ? next : { repositories: [], files: [], by: [] }, context);
		});
	}

	/** Conversation `id`'s turns, followed by `observer`; those from before the plugin are read in first. */
	async observe(
		open: OpenHarness,
		id: ConversationId,
		observer: Observer<Readonly<Book>>,
		context: Context,
	): Promise<Observation<Readonly<Book>>> {
		await this.#next(id, async () => {
			await open.durable.commit(async (tx) => {
				await tx.doc(TurnsDoc, id);
			}, context);
			await this.#read(open, id, context);
		});
		// Made just now if it was not there, and nothing retires it.
		return (await open.durable.observeDoc(TurnsDoc, id, observer, context))!;
	}

	async files(open: OpenHarness, id: ConversationId, entry: number, context: Context): Promise<ChangedFile[]> {
		const kept = await open.durable.snapshot(FilesDoc, id, String(entry), context);
		return kept === undefined ? [] : kept.files.map((file) => ({ ...file }));
	}

	async calls(open: OpenHarness, id: ConversationId, entry: number, context: Context): Promise<TurnCall[]> {
		const book = await open.durable.snapshot(TurnsDoc, id, context);
		const turn = book?.items.find((item) => item.entry === entry);
		if (turn === undefined) return [];
		return callsIn(await entriesFrom(open, id, turn.first, entry, context));
	}

	/** Reads the entries since the last time into turns, and answers the newest turn that ended in them. */
	async #read(open: OpenHarness, id: ConversationId, context: Context): Promise<number | undefined> {
		const book = await open.durable.snapshot(TurnsDoc, id, context);
		const read = book?.read ?? 0;
		const entries = await entriesFrom(open, id, read + 1, undefined, context);
		const last = entries.at(-1);
		if (last === undefined) return undefined;
		const now = { ...(book?.open ?? { first: 0, calls: 0, failed: 0 }) };
		const ended = readTurns(entries, now);
		await open.durable.commit(async (tx) => {
			const kept = await tx.doc(TurnsDoc, id);
			for (const turn of ended) kept.items.push({ ...turn, files: null, added: 0, removed: 0 });
			if (kept.items.length > TURNS_MAX) kept.items.splice(0, kept.items.length - TURNS_MAX);
			kept.open = now;
			kept.read = last.id;
		}, context);
		return ended.at(-1)?.entry;
	}

	/** `work` once all before it for `id` is done. */
	#next(id: ConversationId, work: (open: OpenHarness) => Promise<void>): Promise<void> {
		const now = (this.#lines.get(id) ?? Promise.resolve()).then(() => this.#try(work));
		this.#lines.set(id, now);
		return now;
	}

	/** `work`, whose failure is reported, never thrown: the agent works on. */
	async #try(work: (open: OpenHarness) => Promise<void>): Promise<void> {
		const open = this.#harness();
		if (open === undefined || open.closing) return;
		try {
			await work(open);
		} catch (error) {
			if (!open.closing) reportError("jl.turn-review", error);
		}
	}
}

/**
 * What the folder worked in holds, where git does not answer for it: all of repository `root` where git fails there. None
 * where a look at one of `folders` has it.
 */
async function look(
	env: ExecutionEnv,
	at: LocationInput,
	root: string | undefined,
	folders: readonly KeptFolder[],
	context: Context,
): Promise<KeptFolder | Missed | undefined> {
	const folder = await realPath(env, root ?? at.folder, context);
	if (folder === undefined) return { why: "unreadable", folder: at.folder, count: 0 };
	if (folders.some((kept) => kept.at.machine === at.machine && passes(kept.root, folder))) return undefined;
	const found = await lookThrough(env, folder, context);
	if (typeof found === "string") return { why: found, folder, count: 0 };
	const own = await keepLook(env, found, context);
	return own === undefined ? { why: "unreadable", folder, count: 0 } : { at, root: folder, folder: own };
}

/** The conversations that started `id`, a subagent's: the one that did, the one that started that, and so on. */
async function above(open: OpenHarness, id: ConversationId, context: Context): Promise<ConversationId[]> {
	return open.durable.commit(async (tx) => {
		const found: ConversationId[] = [];
		for (let one = await tx.conversation(id); one?.owner !== undefined; ) {
			found.push(one.owner.conversationId);
			one = await tx.conversation(one.owner.conversationId);
		}
		return found;
	}, context);
}

/** The entries of conversation `id` from `first` to `last`, oldest first. */
async function entriesFrom(
	open: OpenHarness,
	id: ConversationId,
	first: number,
	last: number | undefined,
	context: Context,
): Promise<EntryLike[]> {
	const conversation = await open.durable.conversation(id, context);
	if (conversation === undefined) return [];
	const found: EntryLike[] = [];
	// An entry's id is a number Durable brands.
	const query = {
		minEntryId: first as EntryId,
		...(last === undefined ? {} : { maxEntryId: last as EntryId }),
		order: "ascending" as const,
	};
	let cursor: Parameters<typeof conversation.entries>[2];
	do {
		const page = await conversation.entries(query, PAGE, cursor, context);
		found.push(...page.items);
		cursor = page.next;
	} while (cursor !== undefined);
	return found;
}
