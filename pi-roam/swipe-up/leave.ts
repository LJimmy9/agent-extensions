// Deleting the session open now, in the order Pi's own sidebar has it: the page goes to the place above first, then the
// session goes, so neither "Not available" nor another session shows in between. What Pi's leaves open is closed here: a
// delete that didn't come about brings the person back to their session and says why, and Back never comes to a session
// that is gone, not to the steps its tabs left in the history either.

import { withAbortSignal, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { replaceAddress, useAction, useLinks } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Answer, noticingLoss } from "./loss.ts";
import { swipeUpPlugin } from "./plugin.ts";
import type { Server } from "./sessions.ts";
import { type Gone, keepsDraft, placeOfGone, stepPast } from "./steps.ts";

/** Deletes a session, as its place's Move gives it. */
export type Remove = (session: WorkspaceId, context: Parameters<typeof withAbortSignal>[1]) => Promise<unknown>;

/** A session being left and deleted. */
type Leaving = {
	readonly session: WorkspaceId;
	readonly place: WorkspaceId;
	/** Where the page was, its tab too. */
	readonly from: string;
	readonly remove: Remove;
};

/** A delete that didn't come about, and why; `undefined`: Pi didn't answer. */
export type NotDeleted = {
	readonly session: WorkspaceId;
	readonly place: WorkspaceId;
	readonly why: string | undefined;
};

/** How long the page may take to leave: past it something else moved it (the person's Back), and nothing is deleted. */
const LEAVE_MS = 4000;
/** How long Pi may take to answer. */
const ANSWER_MS = 10_000;

/**
 * Answers what leaves and deletes the session open now (`open`, told as the page shows it); `notDeleted` is told once the
 * page is back at it.
 */
export function useLeave({
	open,
	server,
	notDeleted,
}: {
	readonly open: WorkspaceId | undefined;
	readonly server: Server;
	readonly notDeleted: (what: NotDeleted) => void;
}): (session: WorkspaceId, place: WorkspaceId, remove: Remove) => void {
	const links = useLinks();
	const { run } = useAction();
	const [leaving, setLeaving] = useState<Leaving>();
	/** The delete under way: once per leaving. */
	const under = useRef<{ readonly of: Leaving; readonly giveUp: AbortController }>(undefined);
	const { connected } = server;
	const now = useRef({ open, notDeleted, connected });
	useEffect(() => {
		now.current = { open, notDeleted, connected };
	});
	const left = leaving !== undefined && open !== leaving.session;

	useEffect(() => {
		if (leaving === undefined || left) return;
		const timer = setTimeout(() => setLeaving(undefined), LEAVE_MS);
		return () => clearTimeout(timer);
	}, [leaving, left]);

	useEffect(() => {
		if (leaving === undefined || !left || under.current?.of === leaving) return;
		const { session, place, from, remove } = leaving;
		const giveUp = new AbortController();
		under.current = { of: leaving, giveUp };
		const late = setTimeout(() => giveUp.abort(), ANSWER_MS);
		// The connection went while the page left: a call now would be kept for the next one (below).
		if (!now.current.connected) giveUp.abort();
		const answer: Answer = { lost: false };
		void run((ctx) => {
			giveUp.signal.throwIfAborted();
			return noticingLoss(remove(session, withAbortSignal(giveUp.signal, ctx)), answer);
		}).then((result) => {
			clearTimeout(late);
			// Another one may be on its way by now.
			setLeaving((which) => (which === leaving ? undefined : which));
			if (result.kind === "done") return keepGone(session, place);
			// The entry the page left: its address and tab again, its draft as it was. Not if the person is elsewhere by now.
			if (now.current.open === undefined) replaceAddress(from);
			const why = result.kind === "failed" && !answer.lost && !giveUp.signal.aborted ? result.error : undefined;
			now.current.notDeleted({ session, place, why });
		});
	}, [leaving, left, run]);

	// Pi would keep the call for the next connection, however long after: never this one.
	useEffect(() => {
		if (!connected) under.current?.giveUp.abort();
	}, [connected]);

	return useCallback(
		(session, place, remove) => {
			setLeaving({ session, place, from: `${location.pathname}${location.search}`, remove });
			links.replace({ kind: "workspace", workspace: place });
		},
		[links],
	);
}

/** Where the deleted sessions are kept, with their places: for the tab's life, so also over a reload. */
const GONE = swipeUpPlugin.id("gone");
/** As many as a history has steps, in most browsers. */
const GONE_MAX = 50;

/** `session` is deleted: the page shows it no more, and `place` where a step of the history has nothing else. */
export function keepGone(session: WorkspaceId, place: WorkspaceId): void {
	try {
		sessionStorage.setItem(GONE, JSON.stringify([[session, place], ...gone()].slice(0, GONE_MAX)));
	} catch {
		// No storage: Back then shows what Pi says of a session that is gone.
	}
}

function gone(): Gone {
	try {
		const kept: unknown = JSON.parse(sessionStorage.getItem(GONE) ?? "[]");
		return Array.isArray(kept) ? (kept as Gone) : [];
	} catch {
		return [];
	}
}

/** The place of the deleted session `url` shows, of those kept (`steps.ts`). */
function goneAt(url: string | null): WorkspaceId | undefined {
	return url === null ? undefined : placeOfGone(new URL(url, location.href).pathname, gone());
}

/** What is read of the browser's Navigation API, which Pi requires. */
type Entry = {
	readonly key: string;
	readonly index: number;
	readonly url: string | null;
	readonly sameDocument: boolean;
};
type Navigation = EventTarget & {
	readonly currentEntry: Entry | null;
	entries(): readonly Entry[];
	traverseTo(key: string): { readonly committed: Promise<unknown>; readonly finished: Promise<unknown> };
};

type NavigateEvent = {
	readonly navigationType: string;
	readonly destination: { readonly url: string; readonly index: number };
};

/** Passes the steps of the history that show a deleted session, the way the person goes; past the last, its place. */
export function useSkipGone(): void {
	const links = useLinks();
	useEffect(() => {
		const { navigation } = window as unknown as { readonly navigation: Navigation };
		let last = navigation.currentEntry?.index ?? 0;
		/** The way of a step to a deleted session on its way: Pi writes its place over it as it lands. */
		let passing: 1 | -1 | undefined;
		const leaving = (event: Event) => {
			const { navigationType, destination } = event as Event & NavigateEvent;
			const passes = navigationType === "traverse" && goneAt(destination.url) !== undefined;
			if (navigationType === "traverse") passing = passes ? (destination.index > last ? 1 : -1) : undefined;
		};
		const landed = () => {
			const here = navigation.currentEntry;
			if (here === null) return;
			const place = goneAt(here.url);
			const onward = passing ?? (place === undefined ? undefined : here.index > last ? 1 : -1);
			passing = undefined;
			last = here.index;
			if (onward === undefined) return;
			const next = stepPast(navigation.entries(), here.index, onward, ({ url }) => goneAt(url) !== undefined);
			// None left, or another document's (from before a reload), which would load the page: the place, at once.
			if (next === undefined || !next.sameDocument) {
				if (place !== undefined) links.replace({ kind: "workspace", workspace: place });
				return;
			}
			const { committed, finished } = navigation.traverseTo(next.key);
			committed.catch(() => {});
			finished.catch(() => {});
		};
		landed();
		navigation.addEventListener("navigate", leaving);
		navigation.addEventListener("currententrychange", landed);
		// WebKit tells a traversal in another site's frame by this alone.
		window.addEventListener("popstate", landed);
		return () => {
			navigation.removeEventListener("navigate", leaving);
			navigation.removeEventListener("currententrychange", landed);
			window.removeEventListener("popstate", landed);
		};
	}, [links]);
}

/** Whether an unsent message to `session` is kept in this browser. */
export function hasDraft(session: WorkspaceId): boolean {
	try {
		return keepsDraft(Object.entries(localStorage), session);
	} catch {
		return false;
	}
}
