// What the picker reads, all of it Pi's public contracts, held as long as a phone shows the page so the sheet opens with
// its rows there. Which sessions there are, their names, times and whether an agent works in them come from one list
// alone (`RolePlaces`: whole and live), so All, a project and a search can't disagree; the others only add to its rows:
// the reader's marks (`RecentSessions`), their pins (the coding app's own list), the requests waiting for them.

import {
	BACKGROUND_CONTEXT,
	PI_WORKSPACE,
	Pi,
	RequestInbox,
	type RolePlaceRow,
	RolePlaces,
	type SelectionRow,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	PageConnection,
	type PagedHold,
	useAction,
	useHeld,
	useMe,
	useNames,
	usePageView,
	useRegistry,
	useRolePlaces,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useMemo, useState } from "react";
import { newestFirst, RecentSessions } from "./lists.ts";
import { swipeUpPlugin } from "./plugin.ts";

/** A session in the picker: its places, and what the sidebar's own parts draw it from (`RailRow`). */
export type SessionItem = {
	readonly id: WorkspaceId;
	readonly name: string;
	/** The place it stands right in, and that place's name. */
	readonly place: WorkspaceId | undefined;
	readonly placeName: string;
	/** Every place over it, Pi first. */
	readonly above: readonly WorkspaceId[];
	readonly touchedAt: SelectionRow["touchedAt"];
	/** An agent works in it, as the server said last (`useServer` says whether that still holds). */
	readonly working: boolean;
	/** Whether the reader may rename it: an editor's tick, by their role there. */
	readonly renames: boolean;
	readonly row: RailRow;
};

/** A place sessions live in: a project, or Pi itself ("Global"). */
export type Place = { readonly workspace: WorkspaceId; readonly name: string; readonly root: boolean };

/** The page's own paging window of each list, one for the page's life. */
const SCREEN = { screen: swipeUpPlugin.id("picker") } as const;

/** The coding app's list of a person's pins, by its registered name: not in its contract; refused, there are none. */
const PINNED: { readonly name: string; readonly "~row"?: WorkspaceId } = { name: "pi.coding.pinned-sessions" };

/** Every session the reader may open, the newest first; `undefined` while the list is on its way. */
export type Sessions =
	| { readonly kind: "loading" | "unavailable" }
	| { readonly kind: "ready"; readonly items: readonly SessionItem[] };

/** `drawn`: the sheet is open, which is when the marks of every session are asked for. */
export function useSessions(drawn: boolean): Sessions {
	const hold = useHeld(RolePlaces, ALL_SESSIONS, LIST);
	const marked = useMarked(useSelection(RecentSessions, { workspace: PI_WORKSPACE, ...SCREEN }), drawn);
	const names = useNames();
	const rows = hold.kind === "ready" ? hold.held.data.list.rows : undefined;
	const kind = hold.kind === "loading" ? "loading" : "unavailable";
	return useMemo(() => {
		if (rows === undefined) return { kind };
		const rootName = (name: string) => names.place(Pi.name, name);
		return { kind: "ready", items: newestFirst(rows.map((row) => itemOf(row, marked.get(row.workspace), rootName))) };
	}, [rows, kind, marked, names]);
}

const ALL_SESSIONS = {
	under: PI_WORKSPACE,
	kind: SessionWorkspace.name,
	containers: false,
	makes: "",
	activity: true,
};
const LIST = ["list"] as const;

type Marked = ReadonlyMap<WorkspaceId, SelectionRow<WorkspaceId>>;

/**
 * The Selection's rows by session, all its pages once the sheet was open. A reconnect starts its window at the first
 * page again: until the others are in, their sessions keep the rows they had, so no mark goes out and comes back.
 */
function useMarked(hold: PagedHold<SelectionRow<WorkspaceId>>, drawn: boolean): Marked {
	const [kept, setKept] = useState<{ readonly of: unknown; readonly rows: Marked }>(NONE_KEPT);
	let { rows } = kept;
	if (hold.kind === "ready" && hold.rows !== kept.of) {
		rows = new Map([...(hold.moreAfter ? rows : []), ...hold.rows.map((row) => [row.row, row] as const)]);
		setKept({ of: hold.rows, rows });
	}
	useEveryPage(hold, drawn);
	return rows;
}

const NONE_KEPT = { of: undefined, rows: new Map() } as const;

/** Asks `hold`'s next page as long as there is one, while the sheet is open. */
function useEveryPage(hold: PagedHold<unknown>, drawn: boolean): void {
	useEffect(() => {
		if (!drawn || hold.kind !== "ready" || !hold.moreAfter) return;
		// Refused (the connection went): the list's next value asks again, or the next opening.
		hold.more(BACKGROUND_CONTEXT).catch(() => {});
	}, [hold, drawn]);
}

/** The pinned sessions' ids. */
export function usePinned(drawn: boolean): ReadonlySet<WorkspaceId> {
	const pinned = useSelection(PINNED, { workspace: PI_WORKSPACE, ...SCREEN });
	useEveryPage(pinned, drawn);
	const rows = pinned.kind === "ready" ? pinned.rows : undefined;
	return useMemo(() => new Set((rows ?? []).map(({ row }) => row)), [rows]);
}

/** The places that hold sessions, Pi first where the reader has a role in it (`root`); none while they load. */
export function usePlaces(): readonly Place[] {
	const places = useRolePlaces(PI_WORKSPACE, CONTAINERS);
	const names = useNames();
	const rows = places.kind === "ready" ? places.rows : undefined;
	return useMemo(
		() =>
			(rows ?? [])
				.map(({ workspace, kind, name, path }) => ({
					workspace,
					name: names.place(kind, name),
					root: kind === Pi.name,
					depth: path.length,
				}))
				.sort((a, b) => a.depth - b.depth),
		[rows, names],
	);
}

const CONTAINERS = { containers: true } as const;

/** What the server said last: who waits for the reader, and whether all that is shown is as it is there now. */
export type Server = {
	/** The workspaces with a request the reader can answer. */
	readonly waiting: ReadonlySet<WorkspaceId>;
	/**
	 * It answered since the page came back, connected and opened the sheet. Pi's own lists don't say: over a lost
	 * connection they keep their last rows, and one that broke without a word (a phone asleep) passes for connected up
	 * to 25 s.
	 */
	readonly current: boolean;
	/** It answered since the page came back and is connected, however slowly since: nothing old is left to catch up on. */
	readonly caughtUp: boolean;
	readonly connected: boolean;
};

/** How long an answer may take before what is shown counts as old. */
const LATE_MS = 1500;
/** How often an open sheet asks. */
const ASK_MS = 5000;

/**
 * Asks the server for the requests waiting, which answers both (see `Server`): as they change, as the sheet opens and
 * every few seconds while it is open, and as the page is connected or seen again.
 */
export function useServer(drawn: boolean): Server {
	const me = useMe();
	const hold = useHeld(RequestInbox, me?.kind === "person" ? NO_PARAMS : undefined, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const seen = usePageSeen();
	const { overlap } = useAction(held);
	const [waiting, setWaiting] = useState<ReadonlySet<WorkspaceId>>(NOTHING);
	/** The visit of the page (`seen`) the last answer came in: none while one is late or the connection is gone. */
	const [answered, setAnswered] = useState<number>();
	/** The visit of the last answer, also while the next one is late. */
	const [reached, setReached] = useState<number>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what asks again.
	useEffect(() => {
		if (!connected) {
			setAnswered(undefined);
			setReached(undefined);
		}
		if (held === undefined || !connected || seen === HIDDEN) return;
		let over = false;
		let late: ReturnType<typeof setTimeout> | undefined;
		const ask = () => {
			// One still out: its answer, or the connection's end, comes first.
			if (late !== undefined) return;
			late = setTimeout(() => setAnswered(undefined), LATE_MS);
			void overlap((ctx) => held.plain.actionablePage({ limit: 100 }, ctx)).then((reply) => {
				clearTimeout(late);
				late = undefined;
				if (over) return;
				setAnswered(reply.kind === "done" ? seen : undefined);
				if (reply.kind === "done") setReached(seen);
				if (reply.kind === "done") setWaiting(new Set(reply.value.rows.map((row) => row.workspace)));
			});
		};
		ask();
		const again = drawn ? setInterval(ask, ASK_MS) : undefined;
		return () => {
			over = true;
			clearTimeout(late);
			clearInterval(again);
		};
	}, [held, revision, overlap, connected, seen, drawn]);
	const asks = me?.kind === "person";
	const current = connected && (!asks || (seen !== HIDDEN && answered === seen));
	const caughtUp = connected && (!asks || (seen !== HIDDEN && reached === seen));
	return useMemo(() => ({ waiting, current, caughtUp, connected }), [waiting, current, caughtUp, connected]);
}

const NO_PARAMS = {};
const REVISION = ["revision"] as const;
const NOTHING: ReadonlySet<WorkspaceId> = new Set();
const HIDDEN = -1;

/** Counts the times the page was seen again (another app, a locked phone before); `HIDDEN` while it isn't. */
function usePageSeen(): number {
	const [seen, setSeen] = useState(() => (document.visibilityState === "hidden" ? HIDDEN : 0));
	useEffect(() => {
		let count = 0;
		const changed = () => setSeen(document.visibilityState === "hidden" ? HIDDEN : ++count);
		document.addEventListener("visibilitychange", changed);
		window.addEventListener("pageshow", changed);
		return () => {
			document.removeEventListener("visibilitychange", changed);
			window.removeEventListener("pageshow", changed);
		};
	}, []);
	return seen;
}

/** The time now, for how long ago each session was active: read as the sheet opens or the page is seen, each minute. */
export function useNow(drawn: boolean): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!drawn) return;
		const read = () => setNow(Date.now());
		read();
		const timer = setInterval(read, 60_000);
		// A sleeping phone stops timers: without this the times stay as they were for up to a minute.
		document.addEventListener("visibilitychange", read);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", read);
		};
	}, [drawn]);
	return now;
}

/** Where the page is: the session it shows, if one, and the place a new session starts at. */
export type Here = {
	readonly session: { readonly id: WorkspaceId; readonly name: string } | undefined;
	readonly place: WorkspaceId | undefined;
};

export function useHere(): Here {
	const page = usePageView();
	const path = page.kind === "app" || page.kind === "target" ? page.path : undefined;
	return useMemo(() => {
		const last = path?.at(-1);
		return {
			session: last?.kind === SessionWorkspace.name ? { id: last.workspace, name: last.name } : undefined,
			place: path?.findLast((row) => row.kind !== SessionWorkspace.name)?.workspace,
		};
	}, [path]);
}

/** A row with its marks as an item: one object while neither changes, so an unchanged session is drawn once. */
function itemOf(
	row: RolePlaceRow,
	marked: SelectionRow<WorkspaceId> | undefined,
	rootName: (name: string) => string,
): SessionItem {
	const kept = items.get(row);
	if (kept !== undefined && kept.marked === marked && kept.rootName === rootName) return kept.item;
	const { workspace: id, name, role, activity } = row;
	const over = row.path.slice(0, -1);
	const place = over.at(-1);
	const touchedAt = activity?.touchedAt ?? (0 as SessionItem["touchedAt"]);
	const attention = activity?.attention ?? "none";
	const item: SessionItem = {
		id,
		name,
		place: place?.workspace,
		placeName: place === undefined ? "" : over.length === 1 ? rootName(place.name) : place.name,
		above: over.map(({ workspace }) => workspace),
		touchedAt,
		working: attention === "working",
		renames: role === "editor" || role === "admin",
		row: {
			kind: "workspace",
			workspace: id,
			workspaceKind: SessionWorkspace.name,
			name,
			path: place === undefined ? [id] : [place.workspace, id],
			presence: {
				kind: "present",
				touchedAt,
				attention,
				summary: marked?.summary ?? null,
				marks: marked?.marks ?? {},
			},
			access: undefined,
		},
	};
	items.set(row, { marked, rootName, item });
	return item;
}

const items = new WeakMap<
	RolePlaceRow,
	{ readonly marked: unknown; readonly rootName: unknown; readonly item: SessionItem }
>();
