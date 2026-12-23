// What the picker's sheet holds, the most used nearest the thumb. From the bottom up: the bar (search, a new session),
// the projects (one tap shows a project's sessions), the pinned sessions, the others, the newest lowest; at the top what
// can wait: the session open now, and the ways to the Inbox and the app's sidebar.
//
// There is one list, whole and in one order; a project and a search show a part of it. It stands on its foot: DOM order
// is the most likely session first (what a screen reader and Tab meet), drawn from the bottom up. While the sheet is
// open nothing changes place under the thumb (`steady`); names, times and marks follow at once.

import { Button, IconButton, Search } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace, messages as sessionsMessages } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ChevronRightIcon,
	DeleteIcon,
	DockToRightIcon,
	EditIcon,
	FolderIcon,
	homePath,
	InboxIcon,
	KeepIcon,
	navigate,
	useLinks,
	useMessages,
	usePreHold,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows } from "@earendil-works/pi-roam/v1/web/coding";
import {
	memo,
	type ReactNode,
	type RefObject,
	useCallback,
	useDeferredValue,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ago, placesByUse, search, standsIn, steady } from "./lists.ts";
import { keepGone, type NotDeleted, useLeave, useSkipGone } from "./leave.ts";
import { messages } from "./messages.ts";
import styles from "./picker.module.css";
import { Question } from "./question.tsx";
import { Rename } from "./rename.tsx";
import {
	type Here,
	type Place,
	type Server,
	type SessionItem,
	useHere,
	useNow,
	usePinned,
	usePlaces,
	useServer,
	useSessions,
} from "./sessions.ts";

/** What needs the sheet tall, whatever height it rests at: a search, or a name being written in the list. */
export type Busy = "search" | "rename" | undefined;

/** Where a name is being written: a session's row, or the sheet's head (the session open now, there too). */
type Renaming = { readonly at: "row" | "head"; readonly session: WorkspaceId };

/**
 * The sheet's parts (see the file's head). `drawn`: the sheet is open; `onBusy`: told what it is busy with; `hold`:
 * called as something else comes under the finger, whose next tap may still be meant for what was there (`useHold`).
 */
export function Contents({
	drawn,
	onBusy,
	hold,
	sheet,
	toSidebar,
}: {
	readonly drawn: boolean;
	readonly onBusy: (busy: Busy) => void;
	readonly hold: () => void;
	/** The sheet's own opening and closing; `leave`: closed for the page's next screen, which must not get the tap. */
	readonly sheet: { readonly open: () => void; readonly leave: () => void };
	readonly toSidebar: () => void;
}) {
	const { t, locale } = useMessages(messages);
	const sessionsWords = useMessages(sessionsMessages);
	const sessions = useSessions(drawn);
	const pinned = usePinned(drawn);
	const allPlaces = usePlaces();
	const here = useHere();
	const server = useServer(drawn);
	const now = useNow(drawn);
	const [chosen, setChosen] = useState<WorkspaceId>();
	const [query, setQuery] = useState<string>();
	const [renaming, setRenaming] = useState<Renaming>();
	/** The session asked about: whether to delete it. */
	const [asked, setAsked] = useState<WorkspaceId>();
	/** The open session's delete that didn't come about: the sheet opens again with its question, which says why. */
	const [failed, setFailed] = useState<NotDeleted>();
	const field = useRef<HTMLInputElement>(null);
	// Each opening starts at the same place: every project, no search.
	const [wasDrawn, setWasDrawn] = useState(drawn);
	if (wasDrawn !== drawn) {
		setWasDrawn(drawn);
		setRenaming(undefined);
		setAsked(drawn ? failed?.session : undefined);
		if (!drawn) setFailed(undefined);
		if (drawn) {
			setChosen(undefined);
			setQuery(undefined);
		}
	}

	// The order holds from the opening to the close, however slow Pi answers and whatever happens to the connection. Only a
	// sheet opened before the page has caught up, after a sleep, takes it once that is done.
	const [settled, setSettled] = useState(false);
	const settles = drawn && (settled || server.caughtUp);
	if (settled !== settles) setSettled(settles);
	const during = settles ? "open" : undefined;
	const newest = sessions.kind === "ready" ? sessions.items : NO_ITEMS;
	const items = useSteady(newest, during, itemId);
	const pins = useSteadyPins(items, pinned, during);
	const places = useSteady(usePlacesShown(allPlaces, newest), during, placeId);
	const searching = query !== undefined;
	const place = searching ? undefined : places.find(({ workspace }) => workspace === chosen);
	const words = useDeferredValue(query ?? "").trim();
	const found = useMemo(() => (words === "" ? undefined : search(items, words)), [words, items]);
	const listed = useMemo(
		() => found ?? (place === undefined ? items : items.filter(({ above }) => standsIn(above, place.workspace))),
		[found, items, place],
	);
	const busy = searching ? "search" : renaming?.at === "row" ? "rename" : undefined;
	useLayoutEffect(() => onBusy(busy), [onBusy, busy]);

	const stopSearch = () => {
		setQuery(undefined);
		field.current?.blur();
	};
	const startRename = (next: Renaming | undefined) => {
		hold();
		setRenaming(next);
	};
	const onRename = useEvent((session: WorkspaceId) => startRename({ at: "row", session }));
	const onRenamed = useEvent(() => startRename(undefined));
	const onAsk = useEvent((session: WorkspaceId | undefined) => {
		hold();
		setFailed(undefined);
		setAsked(session);
	});
	const links = useLinks();
	useSkipGone();
	const leave = useLeave({
		open: here.session?.id,
		server,
		notDeleted: (what) => {
			setFailed(what);
			sheet.open();
		},
	});
	// Pi's answer was lost, not the delete: once the list is there and known to be the newest, the session isn't in it.
	const lost =
		failed !== undefined &&
		sessions.kind === "ready" &&
		server.current &&
		!newest.some(({ id }) => id === failed.session);
	const elsewhere = here.session !== undefined && here.session.id !== failed?.session;
	useEffect(() => {
		if (!lost || failed === undefined) return;
		keepGone(failed.session, failed.place);
		// In another session by now: the person stays there, and only the question goes.
		if (elsewhere) return;
		sheet.leave();
		links.replace({ kind: "workspace", workspace: failed.place });
	}, [lost, failed, elsewhere, sheet, links]);
	const toDelete = asked === undefined ? undefined : items.find(({ id }) => id === asked);
	const nameOf = (of: WorkspaceId) => allPlaces.find(({ workspace }) => workspace === of)?.name ?? "";
	const startAt = place?.workspace ?? here.place ?? allPlaces[0]?.workspace ?? PI_WORKSPACE;
	const current = here.session?.id;
	const row = (item: SessionItem) => (
		<Row
			asked={item.id === toDelete?.id}
			connected={server.connected}
			ago={ago(item.touchedAt, now, locale) ?? sessionsWords.t("underAMinute")}
			current={item.id === current}
			item={item}
			key={item.id}
			onAsk={onAsk}
			onRename={onRename}
			onRenamed={onRenamed}
			pinned={pins.has(item.id)}
			// Its place's name, where the list doesn't say it already.
			place={item.place === place?.workspace ? undefined : item.placeName}
			renaming={renaming?.at === "row" && renaming.session === item.id}
			waiting={server.waiting.has(item.id)}
			working={item.working && server.current}
		/>
	);
	const pinnedRows = found === undefined ? listed.filter(({ id }) => pins.has(id)) : NO_ITEMS;
	const otherRows = found === undefined ? listed.filter(({ id }) => !pins.has(id)) : listed;

	return (
		<>
			<Head
				here={here}
				asked={toDelete !== undefined && toDelete.id === current}
				item={newest.find(({ id }) => id === current)}
				onAsk={onAsk}
				onRename={() => current !== undefined && startRename({ at: "head", session: current })}
				onRenamed={onRenamed}
				place={place}
				renaming={renaming?.at === "head" && renaming.session === current}
				server={server}
				toSidebar={toSidebar}
			/>
			<Scroller drawn={drawn} foot={`${place?.workspace}:${words}`}>
				{pinnedRows.length > 0 ? (
					<section aria-label={t("pinned")} className={styles.group}>
						<ul className={styles.rows}>{pinnedRows.map(row)}</ul>
						<p aria-hidden className={styles.label}>
							{t("pinned")}
						</p>
					</section>
				) : null}
				<ul
					aria-label={t(found === undefined ? "sessions" : "found")}
					className={styles.rows}
					data-jl-picker-found={found === undefined ? undefined : ""}
				>
					{otherRows.map(row)}
				</ul>
				{sessions.kind === "unavailable" ? (
					<p className={styles.note}>{t("unavailable")}</p>
				) : listed.length === 0 ? (
					<p className={styles.note}>
						{t(sessions.kind === "loading" ? "loading" : found === undefined ? "none" : "notFound")}
					</p>
				) : null}
			</Scroller>
			{searching ? null : (
				<fieldset aria-label={t("projects")} className={styles.places} data-jl-picker-places="">
					<PlaceButton chosen={place === undefined} onPress={() => setChosen(undefined)}>
						{t("all")}
					</PlaceButton>
					{places.map(({ workspace, name }) => (
						<PlaceButton
							chosen={workspace === place?.workspace}
							key={workspace}
							onPress={() => setChosen(workspace)}
						>
							{name}
						</PlaceButton>
					))}
				</fieldset>
			)}
			<div className={styles.bar} data-searching={searching ? "" : undefined}>
				<Search
					aria-label={t("search")}
					autoComplete="off"
					data-jl-picker-search=""
					enterKeyHint="go"
					// Losing the focus doesn't end it: a tap on a session takes the focus first, and must still find it there.
					onChange={(event) => setQuery(event.currentTarget.value)}
					onFocus={() => setQuery((before) => before ?? "")}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
						// By the words as they are now: the rows may still show the ones before.
						const best = search(items, event.currentTarget.value)[0];
						const sheet = event.currentTarget.closest("[data-jl-picker]");
						if (best) sheet?.querySelector<HTMLElement>(`[data-jl-picker-row="${best.id}"]`)?.click();
					}}
					placeholder={t("search")}
					ref={field}
					rootClassName={styles.search}
					value={query ?? ""}
				/>
				{searching ? (
					<Button className={styles.barButton} hierarchy="tertiary" onClick={stopSearch}>
						{t("cancel")}
					</Button>
				) : (
					<Button
						className={styles.barButton}
						data-jl-picker-new=""
						// Where the coding app itself starts a session from elsewhere: its start screen at that place.
						onClick={() => navigate(homePath(["~new", startAt], CodingApp))}
					>
						<span className={styles.newSession}>
							<span className={styles.newLabel}>
								<AddIcon />
								{t("newSession")}
							</span>
							<span className={styles.newPlace}>{t("inPlace", nameOf(startAt))}</span>
						</span>
					</Button>
				)}
			</div>
			{toDelete?.place === undefined ? null : (
				<Question
					failed={failed?.session === toDelete.id ? (failed.why ?? t("deleteNoAnswer")) : undefined}
					item={toDelete}
					key={toDelete.id}
					onEnd={() => onAsk(undefined)}
					onLeave={
						toDelete.id === current
							? (remove) => {
									const { id, place: from } = toDelete;
									if (from === undefined) return;
									sheet.leave();
									leave(id, from, remove);
								}
							: undefined
					}
					place={toDelete.place}
					server={server}
				/>
			)}
		</>
	);
}

/** `call` as one function for the component's life, for rows drawn only when their session changes. */
function useEvent<A extends readonly unknown[]>(call: (...args: A) => void): (...args: A) => void {
	const latest = useRef(call);
	useLayoutEffect(() => {
		latest.current = call;
	});
	return useCallback((...args: A) => latest.current(...args), []);
}

const NO_ITEMS: readonly SessionItem[] = [];
const itemId = ({ id }: SessionItem) => id;
const placeId = ({ workspace }: Place) => workspace;

/** The places to choose from: Pi itself only where sessions stand right in it; the last used first. */
function usePlacesShown(places: readonly Place[], sessions: readonly SessionItem[]): readonly Place[] {
	return useMemo(() => {
		const others = places.filter(({ root }) => !root);
		const inRoot = places.some(
			({ root, workspace }) => root && sessions.some(({ above }) => standsIn(above, workspace)),
		);
		// The nearest first: of a project and the one in it where the session is, the inner one was used.
		const used = sessions.flatMap(({ above }) => above.slice(above.length > 1 ? 1 : 0).reverse());
		return placesByUse(inRoot ? places : others, used);
	}, [places, sessions]);
}

/** `items` in the order they had when `during` last changed, while it is given (see `steady`). */
function useSteady<T>(items: readonly T[], during: string | undefined, idOf: (item: T) => string): readonly T[] {
	const [kept, setKept] = useState<{ readonly during: string | undefined; readonly ids: readonly string[] }>();
	const ready = items.length > 0;
	if (kept?.during !== during && (ready || during === undefined))
		setKept({ during, ids: during === undefined ? [] : items.map(idOf) });
	const ids = kept !== undefined && kept.during === during && during !== undefined ? kept.ids : undefined;
	return useMemo(() => (ids === undefined ? items : steady(items, ids, idOf)), [items, ids, idOf]);
}

/** The pinned ones among `items`; pinned or unpinned elsewhere while the order holds, a session stays where it is. */
function useSteadyPins(
	items: readonly SessionItem[],
	pinned: ReadonlySet<WorkspaceId>,
	during: string | undefined,
): ReadonlySet<WorkspaceId> {
	const [kept, setKept] = useState<{ readonly during: string | undefined; readonly pins: ReadonlySet<WorkspaceId> }>();
	if (items.length > 0 && kept?.during !== during) setKept({ during, pins: pinned });
	return during !== undefined && kept?.during === during ? kept.pins : pinned;
}

/** The sheet's top, what can wait: where the person is (or the project chosen, a way into it), Inbox, the sidebar. */
function Head({
	here,
	item,
	place,
	server,
	renaming,
	asked,
	onRename,
	onRenamed,
	onAsk,
	toSidebar,
}: {
	readonly here: Here;
	/** The session open now, as the list has it. */
	readonly item: SessionItem | undefined;
	readonly place: Place | undefined;
	readonly server: Server;
	readonly renaming: boolean;
	readonly asked: boolean;
	readonly onRename: () => void;
	readonly onRenamed: () => void;
	readonly onAsk: (session: WorkspaceId) => void;
	readonly toSidebar: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const button = useRef<HTMLButtonElement>(null);
	useFocusBack(button, renaming);
	const waiting = server.waiting.size > 0;
	const old = server.current ? null : (
		<span className={styles.old} data-jl-picker-old="">
			{t(server.connected ? "checking" : "offline")}
		</span>
	);
	const session = here.session;
	return (
		<div
			className={styles.head}
			data-renaming={renaming ? "" : undefined}
			data-session={place === undefined && item !== undefined ? "" : undefined}
		>
			<span aria-hidden className={styles.handle} />
			{renaming && session !== undefined ? (
				<Rename connected={server.connected} name={session.name} onEnd={onRenamed} session={session.id} />
			) : (
				<>
					{place !== undefined ? (
						<a
							aria-label={t("openProject", place.name)}
							className={styles.project}
							data-jl-picker-project=""
							href={links.href({ kind: "workspace", workspace: place.workspace })}
						>
							<FolderIcon />
							<span className={styles.titles}>
								{old ??
									(session === undefined ? null : (
										<span className={styles.titleLine} data-jl-picker-current={session.id}>
											<span className={styles.name}>{t("openNowIs", session.name)}</span>
										</span>
									))}
								<span className={styles.name}>{place.name}</span>
							</span>
							<ChevronRightIcon />
						</a>
					) : session !== undefined ? (
						<p aria-current="page" className={styles.titles} data-jl-picker-current={session.id}>
							<span className={styles.titleLine}>
								{old ?? (
									<>
										<span>{t("openNow")}</span>
										{item === undefined ? null : <State item={item} working={item.working} />}
									</>
								)}
							</span>
							<span className={styles.name}>{session.name}</span>
						</p>
					) : (
						<p className={styles.titles}>
							{old}
							<span className={styles.heading}>{t("sessions")}</span>
						</p>
					)}
					{place === undefined && item !== undefined ? (
						<span className={styles.own}>
							{item.renames ? (
								<IconButton
									aria-label={t("renameSession", item.name)}
									className={styles.rowButton}
									data-jl-picker-rename-current=""
									density="default"
									onClick={onRename}
									ref={button}
								>
									<EditIcon />
								</IconButton>
							) : null}
							{item.place === undefined ? null : (
								<Delete asked={asked} inHead item={item} onAsk={onAsk} place={item.place} />
							)}
						</span>
					) : null}
					<IconButton
						aria-label={t(waiting ? "inboxWaiting" : "inbox")}
						className={styles.headButton}
						density="default"
						onClick={() => navigate(homePath(["~inbox"], CodingApp))}
					>
						<span className={styles.inbox} data-waiting={waiting ? "" : undefined}>
							<InboxIcon />
						</span>
					</IconButton>
					<IconButton
						aria-label={t("sidebar")}
						className={styles.headButton}
						data-jl-picker-sidebar=""
						density="default"
						onClick={toSidebar}
					>
						<DockToRightIcon />
					</IconButton>
				</>
			)}
			<span aria-live="polite" className={styles.unseen}>
				{server.connected ? "" : t("offline")}
			</span>
		</div>
	);
}

/** Gives `button` the focus back as the field or question that took it (`away`) goes, unless it went elsewhere. */
function useFocusBack(button: RefObject<HTMLElement | null>, away: boolean): void {
	const was = useRef(away);
	useLayoutEffect(() => {
		if (was.current && !away && (document.activeElement ?? document.body) === document.body)
			button.current?.focus({ preventScroll: true });
		was.current = away;
	}, [button, away]);
}

/**
 * How it stands with a session: the sidebar's own mark (its comet while an agent works, unread, failed), and beside the
 * comet the word, which says it where nothing may move, and at a glance. `working`: whether one is known to work now;
 * else a session last seen at work has no mark, rather than one that may be wrong.
 */
function State({ item, working }: { readonly item: SessionItem; readonly working: boolean }) {
	const { t } = useMessages(sessionsMessages);
	const Mark = useRegistry(CodingRailRows)?.get(SessionWorkspace.name)?.mark;
	if (Mark === undefined || (item.working && !working)) return null;
	return (
		<>
			<span className={styles.mark}>
				<Mark row={item.row} />
			</span>
			{working ? (
				// The mark is named so for a screen reader already.
				<span aria-hidden className={styles.working}>
					{t("markWorking")}
				</span>
			) : null}
		</>
	);
}

/** One session: a link to it, below its name how it stands with it, its place and time; beside the link its buttons. */
const Row = memo(function Row({
	item,
	place,
	ago: time,
	pinned,
	waiting,
	working,
	current,
	renaming,
	asked,
	connected,
	onRename,
	onRenamed,
	onAsk,
}: {
	readonly item: SessionItem;
	readonly place: string | undefined;
	/** How long ago it was last active. */
	readonly ago: string;
	readonly pinned: boolean;
	readonly waiting: boolean;
	/** An agent works in it, for sure (see `State`). */
	readonly working: boolean;
	/** It is the session open now. */
	readonly current: boolean;
	readonly renaming: boolean;
	/** Whether to delete it is being asked. */
	readonly asked: boolean;
	readonly connected: boolean;
	readonly onRename: (session: WorkspaceId) => void;
	readonly onRenamed: () => void;
	readonly onAsk: (session: WorkspaceId) => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const preHold = usePreHold();
	const look = useRegistry(CodingRailRows)?.get(SessionWorkspace.name);
	const button = useRef<HTMLButtonElement>(null);
	useFocusBack(button, renaming);
	if (renaming)
		return (
			<li className={styles.item}>
				<Rename connected={connected} name={item.name} onEnd={onRenamed} session={item.id} />
			</li>
		);
	return (
		<li className={styles.item} data-asked={asked ? "" : undefined} data-current={current ? "" : undefined}>
			<a
				aria-current={current ? "page" : undefined}
				className={styles.row}
				data-jl-picker-row={item.id}
				draggable={false}
				href={links.href({ kind: "workspace", workspace: item.id })}
				// As the sidebar's rows: what its screen reads first is asked for at the press.
				onPointerDown={() => look?.prehold?.(item.row, preHold)}
			>
				<span className={styles.name}>{item.name}</span>
				<span className={styles.line}>
					<State item={item} working={working} />
					{waiting ? <span className={styles.waiting}>{t("waiting")}</span> : null}
					{current ? <span>{t("openNow")}</span> : null}
					{pinned ? <KeepIcon /> : null}
					{place ? <span className={styles.place}>{place}</span> : null}
					<span>{time}</span>
				</span>
			</a>
			{item.renames ? (
				<IconButton
					aria-label={t("renameSession", item.name)}
					className={styles.rowButton}
					data-jl-picker-rename-button={item.id}
					density="default"
					onClick={() => onRename(item.id)}
					ref={button}
				>
					<EditIcon />
				</IconButton>
			) : null}
			{item.place === undefined ? null : <Delete asked={asked} item={item} onAsk={onAsk} place={item.place} />}
		</li>
	);
});

/** Asks whether to delete a session for good (`Question`). Only for who may: Move at its place, as in the sidebar. */
function Delete({
	item,
	place,
	asked,
	inHead = false,
	onAsk,
}: {
	readonly item: SessionItem;
	readonly place: WorkspaceId;
	readonly asked: boolean;
	/** It stands at the sheet's top, for the session open now. */
	readonly inHead?: boolean;
	readonly onAsk: (session: WorkspaceId) => void;
}) {
	const { t } = useMessages(messages);
	const above = useWorkspace(place, NO_READ);
	const button = useRef<HTMLButtonElement>(null);
	useFocusBack(button, asked);
	if (above.kind !== "ready" || above.held.can.move === undefined) return null;
	return (
		<IconButton
			aria-label={t("deleteSession", item.name)}
			className={styles.rowButton}
			data-jl-picker-delete={inHead ? undefined : item.id}
			data-jl-picker-delete-current={inHead ? "" : undefined}
			density="default"
			onClick={() => onAsk(item.id)}
			ref={button}
		>
			<DeleteIcon />
		</IconButton>
	);
}

const NO_READ = [] as const;

/** A choice of the projects' row. */
function PlaceButton({
	chosen,
	onPress,
	children,
}: {
	readonly chosen: boolean;
	readonly onPress: () => void;
	readonly children: ReactNode;
}) {
	return (
		<button aria-pressed={chosen} className={styles.choice} onClick={onPress} type="button">
			<span className={styles.pill}>{children}</span>
		</button>
	);
}

/** The scrolling middle, standing on its foot: at the newest when the sheet opens and when `foot` changes. */
function Scroller({
	drawn,
	foot,
	children,
}: {
	readonly drawn: boolean;
	readonly foot?: string;
	readonly children: ReactNode;
}) {
	const scroller = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	useFoot(scroller, content, `${drawn}:${foot}`);
	return (
		<div className={styles.scroller} data-jl-picker-list="" ref={scroller}>
			<div className={styles.stack} ref={content}>
				{children}
			</div>
		</div>
	);
}

/**
 * Keeps what a scroller shows in place against its foot as it or its content changes height (the sheet dragged taller,
 * sessions added on top), and goes to the foot when `to` changes.
 */
function useFoot(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, to: string): void {
	const below = useRef(0);
	useLayoutEffect(() => {
		const element = scroller.current;
		const inner = content.current;
		if (element === null || inner === null) return;
		// The height `below` was read at: a scroll told after a resize is the browser's, and `place` puts it right.
		let room = element.scrollHeight - element.clientHeight;
		const place = () => {
			room = element.scrollHeight - element.clientHeight;
			element.scrollTop = room - below.current;
			// A name being written stays in sight as the keyboard takes its room.
			const written = element.querySelector("[data-jl-picker-rename]")?.getBoundingClientRect();
			if (written === undefined) return;
			const seen = element.getBoundingClientRect();
			element.scrollTop += Math.min(0, written.top - seen.top) || Math.max(0, written.bottom - seen.bottom);
			below.current = Math.max(0, room - element.scrollTop);
		};
		const scrolled = () => {
			if (element.scrollHeight - element.clientHeight === room)
				below.current = Math.max(0, room - element.scrollTop);
		};
		const resized = new ResizeObserver(place);
		resized.observe(element);
		resized.observe(inner);
		element.addEventListener("scroll", scrolled, { passive: true });
		return () => {
			resized.disconnect();
			element.removeEventListener("scroll", scrolled);
		};
	}, [scroller, content]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `to` is what sends it to the foot.
	useLayoutEffect(() => {
		below.current = 0;
		if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
	}, [scroller, to]);
}
