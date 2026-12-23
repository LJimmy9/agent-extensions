// What the plugin keeps of a conversation, in Durable's documents: its turns with their counts (`TurnsDoc`), and each
// turn's changed files (`FilesDoc`, by its answer's entry). `TurnBook` writes them: the folder's state before a turn's
// first tool call, and at the turn's end the turns that ended and what changed since. One thing at a time for each
// conversation, so a turn's comparison is over before the next one's first tool runs.

import { BACKGROUND_CONTEXT, type Context, reportError } from "@earendil-works/pi-roam/v1";
import { conversationKey, type LocationInput } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineDoc,
	defineDocFamily,
	type EntryId,
	type Observation,
	type Observer,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ChangedFile, Turn, TurnCall } from "./own.ts";
import { turnReviewPlugin } from "./plugin.ts";
import { changesSince, dropSnapshot, type Snapshot, takeSnapshot } from "./snapshot.ts";
import { callsIn, type EntryLike, readTurns } from "./turns.ts";

/** A turn as kept, with its first entry. */
type KeptTurn = Turn & { first: number };
type Book = {
	items: KeptTurn[];
	/** The turn still open: its first entry and calls so far, and the newest entry read. */
	open: { first: number; calls: number; failed: number };
	read: number;
	/** The folder's state before the open turn's first tool call. */
	before: { at: LocationInput; snapshot: Snapshot } | null;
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
	initial: () => ({ items: [], open: { first: 0, calls: 0, failed: 0 }, read: 0, before: null }),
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

/** The turns of the conversations of one session's worker. */
export class TurnBook {
	readonly #harness: () => OpenHarness | undefined;
	readonly #lines = new Map<ConversationId, Promise<unknown>>();
	/** The conversations whose folder's state was taken, or tried, for the turn that is open. */
	readonly #begun = new Set<ConversationId>();

	constructor(harness: () => OpenHarness | undefined) {
		this.#harness = harness;
	}

	/** Before a tool runs: the folder's state is kept, once a turn. Never fails: the tool runs whatever happens. */
	async begin(id: ConversationId, context: Context): Promise<void> {
		if (this.#begun.has(id)) return this.#settled(id);
		this.#begun.add(id);
		await this.#next(id, async (open) => {
			const book = await open.durable.snapshot(TurnsDoc, id, context);
			// A worker that started anew in the middle of a turn goes on with what it has.
			if (book !== undefined && book.before !== null) return;
			const at = await open.location(conversationKey(id), context);
			const env = at === undefined ? undefined : await open.env(at, context);
			if (at === undefined || env === undefined) return;
			const snapshot = await takeSnapshot(env, at.folder, context);
			if (snapshot === undefined) return;
			await open.durable.commit(async (tx) => {
				(await tx.doc(TurnsDoc, id)).before = { at: { machine: at.machine, folder: at.folder }, snapshot };
			}, context);
		});
	}

	/** A run ended: the turns it ended are counted, then compared with the folder's state before. */
	async end(id: ConversationId): Promise<void> {
		const context = BACKGROUND_CONTEXT;
		await this.#next(id, async (open) => {
			const newest = await this.#read(open, id, context);
			// Stopped or failed: the turn goes on until an answer.
			if (newest === undefined) return;
			this.#begun.delete(id);
			const before = (await open.durable.snapshot(TurnsDoc, id, context))?.before;
			if (before == null) return;
			const env = await open.env(before.at, context);
			const files = env === undefined ? undefined : await changesSince(env, before.snapshot, context);
			await open.durable.commit(async (tx) => {
				if (files !== undefined && files.length > 0)
					(await tx.doc(FilesDoc, id, String(newest), null)).files = files;
				const book = await tx.doc(TurnsDoc, id);
				book.before = null;
				const turn = book.items.find((item) => item.entry === newest);
				if (turn === undefined || files === undefined) return;
				turn.files = files.length;
				turn.added = files.reduce((sum, file) => sum + file.added, 0);
				turn.removed = files.reduce((sum, file) => sum + file.removed, 0);
			}, context);
			if (env !== undefined) await dropSnapshot(env, before.snapshot, context);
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

	/** `work` once all before it for `id` is done. A failure is reported, never thrown: the agent works on. */
	#next(id: ConversationId, work: (open: OpenHarness) => Promise<void>): Promise<void> {
		const before = this.#settled(id);
		const now = before.then(async () => {
			const open = this.#harness();
			if (open === undefined || open.closing) return;
			try {
				await work(open);
			} catch (error) {
				if (!open.closing) reportError("jl.turn-review", error);
			}
		});
		this.#lines.set(id, now);
		return now;
	}

	async #settled(id: ConversationId): Promise<void> {
		await this.#lines.get(id);
	}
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
