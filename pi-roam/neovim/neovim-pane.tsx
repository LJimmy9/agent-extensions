// The pane: Neovim's picture to its edges, and over it only what the person must know, a quiet line while waiting, one
// note at the foot, or why there is no Neovim.

import { Button, EmptyState } from "@earendil-works/elanor-react";
import { isChordError, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	CommandScope,
	useAction,
	useCommand,
	useCommandTakes,
	useErrorText,
	useHeld,
	useHost,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import type { SidePartProps, SideTabNameProps } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { readColors, watchLook } from "./colors.ts";
import { OpenNeovim, RestartNeovim } from "./commands.ts";
import { type Answer, Editor, type EditorView, type Refusal } from "./editor.ts";
import { handOver, nextFrame } from "./handover.ts";
import { KeyRow } from "./key-row.tsx";
import { messages } from "./messages.ts";
import { NeovimIcon } from "./neovim-icon.tsx";
import { NEEDED, Neovim } from "./own.ts";
import styles from "./pane.module.css";
import { after, pendingOf } from "./pending.ts";
import { type SessionWhere, useSessionWhere } from "./session-location.ts";
import { type Session, sessionOf } from "./sessions.ts";
import { mountNeovim } from "./ui/index.ts";

const NO_READ = [] as const;
/** A note without a button goes by itself. */
const NOTE_MS = 5000;
/** No key for this long: the user isn't typing. */
const QUIET_MS = 1000;
/** How long the message box may take to show after its tab was asked for. */
const BOX_MS = 2000;
/** What takes text in a message box. */
const FIELD = "textarea, [contenteditable]";

export function NeovimPane({ session, conversation }: SidePartProps<undefined>) {
	// Keyed: nothing of one session's shows in another's.
	return <Pane conversation={conversation} key={session} session={session} />;
}

/** The chat the pane stands beside. */
type Chat = { readonly session: SessionId; readonly conversation: ConversationKey };

/**
 * The tab's name: marked while files are unsaved. It stands in the session's area as long as the tab does, so it tells
 * the pane its tabs too: a chat hidden behind Neovim has no message box to do it.
 */
export function NeovimTabName({ session, onName }: SideTabNameProps<undefined>) {
	const { t } = useMessages(messages);
	const parts = sessionOf(session);
	const unsaved = useSyncExternalStore(parts.subscribe, parts.unsaved, parts.unsaved);
	const tabs = useSessionTabs();
	useEffect(() => parts.setTabs(tabs), [parts, tabs]);
	const name = unsaved ? t("titleUnsaved") : undefined;
	useEffect(() => onName(name), [onName, name]);
	return null;
}

/** One frame around whatever the pane shows: it keeps the keyboard while that changes. */
function Pane(chat: Chat) {
	return (
		<CommandScope keeps="control-keys">
			<Frame>
				<Content {...chat} />
			</Frame>
		</CommandScope>
	);
}

function Content({ session, conversation }: Chat) {
	const { t } = useMessages(messages);
	const hold = useHeld(Neovim, { session }, NO_READ);
	const where = useSessionWhere(session);
	switch (hold.kind) {
		case "unavailable":
			return <State title={t("noUse")} what={hold.why ?? t("noUseWhat")} />;
		case "failed":
			return <State title={t("failed")} what={hold.error} />;
		case "loading":
		case "ready":
			break;
	}
	if (where.kind === "nowhere") return <State title={t("nowhere")} what={t("nowhereWhat")} />;
	if (where.kind === "failed") return <State title={t("failed")} what={where.error} />;
	if (hold.kind === "loading" || where.kind === "loading") return null;
	const { machine, folder } = where.location;
	// Another folder is another Neovim.
	return (
		<Live
			conversation={conversation}
			key={`${machine} ${folder}`}
			neovim={hold.held}
			session={session}
			where={where}
		/>
	);
}

type Held = Extract<ReturnType<typeof useHeld<typeof Neovim>>, { kind: "ready" }>["held"];

function Live({
	session,
	conversation,
	neovim,
	where,
}: Chat & {
	readonly neovim: Held;
	readonly where: Extract<SessionWhere, { kind: "somewhere" }>;
}) {
	const { t } = useMessages(messages);
	const parts = sessionOf(session);
	const screen = useRef<HTMLDivElement>(null);
	const host = useHost();
	const chat = useHeld(AgentConversation, { session, conversation }, NO_READ);
	/** The person may write in the chat: it has a message box, though not always in the page. */
	const writes = chat.kind !== "ready" || chat.held.can.send !== undefined;
	const action = useAction(neovim);
	const errorText = useErrorText();
	const taken = useCommandTakes();
	const touch = useTouch();
	const shown = usePaneShown();
	const visible = useSyncExternalStore(onVisibility, isVisible);
	const [note, setNote] = useState<string>();
	const { location } = where;

	const ask = async (method: "open" | "renew", life?: string): Promise<Answer> => {
		const asked = await action.overlap(async (ctx): Promise<Answer> => {
			try {
				const { plain } = neovim;
				if (method === "renew") return await plain.renew({ at: location }, ctx);
				return await plain.open(life === undefined ? { at: location } : { at: location, life }, ctx);
			} catch (error) {
				if (isChordError(error) && FINAL.has(error.code)) return { kind: "refused", text: errorText(error) };
				throw error;
			}
		});
		return asked.kind === "done" ? asked.value : { kind: "offline" };
	};
	const takesKey = (event: KeyboardEvent): boolean => {
		// Neovim's own, whatever command has them: nobody could leave insert mode otherwise.
		if ((event.key === "Escape" || event.key === "Tab") && !event.metaKey && !event.altKey) return false;
		return taken(event);
	};
	const restart = async () => {
		const unsaved = await editor?.restart();
		// Without an answer the editor itself says so, and keeps saying it.
		if (unsaved !== undefined && unsaved > 0) setNote(t("unsaved", unsaved));
	};
	const onHost = (name: string, payload: unknown) => {
		if (name === "leave") toMessageBox(parts, conversation);
		if (name === "restart") void restart();
		if (name !== "chat") return;
		const text = String((payload as { text?: unknown } | null)?.text ?? "");
		if (text === "") return;
		const box = parts.box(conversation);
		if (box !== undefined) {
			const focused = editor?.focused ?? false;
			box.append(text);
			// Safari gives a text whose cursor moves the keyboard; it stays here, for the next quote.
			if (focused) editor?.focus();
		} else if (writes) {
			pendingOf(host, session, conversation).set((before) => after(before, text));
			setNote(t("chatLater"));
		} else
			navigator.clipboard?.writeText(text).then(
				() => setNote(t("chatCopied")),
				() => {},
			);
	};
	const onEnded = (focused: boolean) => {
		const tabs = parts.tabs();
		const mine = tabs?.views.find((view) => view.pane === PANE);
		if (tabs === undefined || mine === undefined) return;
		tabs.close([mine.pane]);
		// Once the area has settled the focus itself: it gives it to the pane beside.
		if (focused)
			void nextFrame()
				.then(nextFrame)
				.then(() => toMessageBox(parts, conversation));
	};
	const now = useRef({ ask, takesKey, onHost, onEnded });
	useLayoutEffect(() => {
		now.current = { ask, takesKey, onHost, onEnded };
	});

	const [editor, setEditor] = useState<Editor>();
	const label = t("field");
	useEffect(() => {
		const made = new Editor(screen.current as HTMLDivElement, {
			open: (life) => now.current.ask("open", life),
			renew: () => now.current.ask("renew"),
			connect: (url) => new WebSocket(socketUrl(url)),
			mount: mountNeovim,
			colors: readColors,
			takesKey: (event) => now.current.takesKey(event),
			touch,
			here: HERE.has(window.location.hostname),
			label,
			hold: () => frameOf(screen.current)?.focus({ preventScroll: true }),
			held: () => document.activeElement === frameOf(screen.current),
			holds: () => [null, document.body, frameOf(screen.current)].includes(document.activeElement as HTMLElement),
			onEnded: (focused) => now.current.onEnded(focused),
			onHost: (name, payload) => now.current.onHost(name, payload),
		});
		setEditor(made);
		const leave = parts.setEditor(made);
		return () => {
			leave();
			made.dispose();
		};
	}, [parts, touch, label]);

	// Something else takes its place, and may do so while the user types: the keyboard stays in the pane.
	useLayoutEffect(() => {
		const element = screen.current;
		return () => {
			if (element?.contains(document.activeElement)) frameOf(element)?.focus({ preventScroll: true });
		};
	}, []);

	const view = useSyncExternalStore(editor?.subscribe ?? NOTHING, editor?.view ?? opening, opening);
	useEffect(() => editor?.setShown(shown && visible), [editor, shown, visible]);
	useEffect(() => (editor === undefined ? undefined : watchLook(() => editor.setColors())), [editor]);
	useFocusFromAround(screen, editor, !touch);
	useFocusFromTab(parts, editor, !touch);
	useEffect(() => {
		if (note === undefined) return;
		const timer = setTimeout(() => setNote(undefined), NOTE_MS);
		return () => clearTimeout(timer);
	}, [note]);

	const { phase, slow, copy, stuck } = view;
	const again = () => {
		if (!touch) editor?.focus();
		editor?.again();
	};
	const stopped =
		phase.kind === "stopped" ? (
			<Stopped onAgain={again} why={phase.why} />
		) : phase.kind === "died" ? (
			<State title={t("died")} what={t("diedWhat")}>
				<Again onClick={again}>{t("startAgain")}</Again>
			</State>
		) : phase.kind === "ended" ? (
			<State title={t("closed")}>
				<Again onClick={again}>{t("openAgain")}</Again>
			</State>
		) : null;
	return (
		<>
			<PaneCommands
				onLeave={() => (editor?.focused || stopped !== null ? toMessageBox(parts, conversation) : editor?.focus())}
				onRestart={editor === undefined ? undefined : () => void restart()}
			/>
			<div className={styles.screen} data-lost={phase.kind === "lost" && slow ? "" : undefined} ref={screen} />
			{stopped}
			{phase.kind === "opening" && slow && !stuck ? <output className={styles.wait}>{t("starting")}</output> : null}
			<Notes>
				{phase.kind === "lost" && slow ? <output>{t("reconnecting")}</output> : null}
				{stuck ? (
					<>
						<output>{t("stuck")}</output>
						<Button
							data-neovim-end=""
							density="compact"
							hierarchy="secondary"
							onClick={() => {
								if (!touch) editor?.focus();
								editor?.renew();
							}}
						>
							{t("end")}
						</Button>
					</>
				) : null}
				{note === undefined ? null : <output>{note}</output>}
				{copy === undefined ? null : (
					<>
						<output>{t("copyBlocked")}</output>
						<Button
							density="compact"
							hierarchy="secondary"
							onClick={() => {
								void copyText(copy).then(() => {
									editor?.copied();
									editor?.focus();
								});
							}}
						>
							{t("copy")}
						</Button>
					</>
				)}
			</Notes>
			{touch && stopped === null ? (
				<KeyRow ctrl={view.ctrl} onCtrl={(held) => editor?.holdCtrl(held)} onKeys={(keys) => editor?.input(keys)} />
			) : null}
		</>
	);
}

/** In the pane's own scope: keys with Ctrl reach only the commands handled there. */
function PaneCommands(props: { readonly onLeave: () => void; readonly onRestart: (() => void) | undefined }) {
	useCommand(OpenNeovim, props.onLeave);
	useCommand(RestartNeovim, props.onRestart);
	return null;
}

/**
 * Around everything the pane shows. It has the keyboard whenever no Neovim takes it, one that died or a connection that
 * was lost while the user types: what they type on then goes nowhere, neither to a button nor to the message box.
 */
function Frame({ children }: { readonly children: ReactNode }) {
	const taken = useCommandTakes();
	const drop = (event: { target: EventTarget; currentTarget: EventTarget; nativeEvent: Event } & Droppable) => {
		if (event.target !== event.currentTarget) return;
		if (event.nativeEvent instanceof KeyboardEvent && taken(event.nativeEvent)) return;
		event.preventDefault();
		event.stopPropagation();
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: it takes keys only to drop them.
		<section className={styles.pane} data-neovim-pane="" onKeyDown={drop} onPaste={drop} tabIndex={-1}>
			{children}
		</section>
	);
}

type Droppable = { preventDefault: () => void; stopPropagation: () => void };

function frameOf(element: Element | null | undefined): HTMLElement | null {
	return element?.closest<HTMLElement>("[data-neovim-pane]") ?? null;
}

/**
 * Gives the button in a view that came by itself the keyboard, once no key has come for a while: the user may have been
 * typing, and Enter or a blank would press it.
 */
function useQuietFocus(view: RefObject<HTMLElement | null>): void {
	useEffect(() => {
		const frame = frameOf(view.current);
		if (frame === null || matchMedia(COARSE).matches) return;
		let timer: ReturnType<typeof setTimeout>;
		const wait = () => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				if (document.activeElement === frame) view.current?.querySelector("button")?.focus();
			}, QUIET_MS);
		};
		wait();
		const stop = new AbortController();
		for (const name of ["keydown", "focus"]) frame.addEventListener(name, wait, { signal: stop.signal });
		return () => {
			stop.abort();
			clearTimeout(timer);
		};
	}, [view]);
}

function Notes({ children }: { readonly children: readonly ReactNode[] }) {
	const some = children.some((child) => child !== null);
	return some ? (
		<div className={styles.note} data-neovim-note="">
			{children}
		</div>
	) : null;
}

/** Why there is no Neovim, and the one thing to do about it. */
function Stopped({ why, onAgain }: { readonly why: Refusal; readonly onAgain: () => void }) {
	const { t } = useMessages(messages);
	const again = (label: string) => <Again onClick={onAgain}>{label}</Again>;
	switch (why.kind) {
		case "missing":
			return (
				<State title={t("missing")} what={t("missingWhat", NEEDED)}>
					{again(t("checkAgain"))}
				</State>
			);
		case "old":
			return (
				<State title={t("old", why.version)} what={t("oldWhat", NEEDED)}>
					{again(t("checkAgain"))}
				</State>
			);
		case "noUse":
			return (
				<State title={t("noUse")} what={t("noUseWhat")}>
					{again(t("tryAgain"))}
				</State>
			);
		case "elsewhere":
			return <State title={t("elsewhere")} what={t("elsewhereWhat")} />;
		case "gone":
			return (
				<State title={t("gone")} what={t("goneWhat")}>
					{again(t("tryAgain"))}
				</State>
			);
		case "cantKeep":
			return <State title={t("failed")} what={t("cantKeep")} />;
		case "refused":
			return <State title={t("failed")} what={why.text} />;
		case "failed":
			return (
				<State said={why.detail} title={t("failed")} what={why.detail === "" ? t("noAnswer") : undefined}>
					{again(t("tryAgain"))}
				</State>
			);
	}
}

/** The button in place of Neovim. */
function Again({ onClick, children }: { readonly onClick: () => void; readonly children: ReactNode }) {
	const narrow = useNarrowViewport();
	return (
		<Button
			className={styles.again}
			data-narrow={narrow ? "" : undefined}
			data-neovim-again=""
			hierarchy="secondary"
			onClick={onClick}
		>
			{children}
		</Button>
	);
}

function State(props: {
	readonly title: string;
	readonly what?: string | undefined;
	/** A program's own words. */
	readonly said?: string | undefined;
	readonly children?: ReactNode;
}) {
	const view = useRef<HTMLDivElement>(null);
	useQuietFocus(view);
	return (
		<div className={styles.state} data-neovim-state="" ref={view}>
			<EmptyState.Root className={styles.stateBody}>
				<EmptyState.Illustration className={styles.stateIcon}>
					<NeovimIcon />
				</EmptyState.Illustration>
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Title level={3}>{props.title}</EmptyState.Title>
						{props.what === undefined ? null : <EmptyState.Description>{props.what}</EmptyState.Description>}
						{props.said === undefined || props.said === "" ? null : (
							<pre className={styles.said}>{props.said}</pre>
						)}
					</EmptyState.Copy>
					{props.children === undefined ? null : (
						<EmptyState.Actions className={styles.stateActions}>{props.children}</EmptyState.Actions>
					)}
				</EmptyState.Body>
			</EmptyState.Root>
		</div>
	);
}

/** Shows the chat, if it is hidden, and gives its message box the keyboard. */
function toMessageBox(parts: Session, conversation: ConversationKey): void {
	const tabs = parts.tabs();
	const chat = tabs?.views.find((view) => view.kind === "transcript");
	const drawn = () => {
		const box = parts.box(conversation);
		return isDrawn(box?.element()?.parentElement) ? box : undefined;
	};
	if (chat !== undefined && drawn() === undefined) tabs?.show(chat.pane);
	handOver({
		// A chat hidden in one group with Neovim makes its box anew.
		ready: () => drawn() !== undefined,
		waitMs: BOX_MS,
		focus: () => drawn()?.focus(),
		has: () => hasKeyboard(drawn()?.element()),
	});
}

/** Whether the field of the message box that `part` stands in has the keyboard. */
function hasKeyboard(part: Element | null | undefined): boolean {
	let around = part?.parentElement;
	while (around && around.querySelector(FIELD) === null) around = around.parentElement;
	const now = document.activeElement;
	return now?.matches(FIELD) === true && around?.contains(now) === true;
}

/** Whether it is on the screen; what stands in it without a box of its own (`display: contents`) is as its parent is. */
function isDrawn(element: Element | null | undefined): boolean {
	let at = element;
	while (at && getComputedStyle(at).display === "contents") at = at.parentElement;
	return at?.checkVisibility() ?? false;
}

async function copyText(text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
	} catch {
		// A page without https has no clipboard: the older way works in a press.
		const onCopy = (event: ClipboardEvent) => {
			event.preventDefault();
			event.clipboardData?.setData("text/plain", text);
		};
		document.addEventListener("copy", onCopy, { capture: true, once: true });
		document.execCommand("copy");
		document.removeEventListener("copy", onCopy, { capture: true });
	}
}

/**
 * The pane's body takes the focus when the pane is opened or chosen; it goes on to Neovim. Not from a press on the
 * picture, which Neovim's own part answers, and not on a touch screen, whose keyboard would come up.
 */
function useFocusFromAround(area: RefObject<HTMLElement | null>, editor: Editor | undefined, focuses: boolean): void {
	useEffect(() => {
		const element = area.current;
		const frame = frameOf(element);
		const around = frame?.parentElement?.closest<HTMLElement>("[tabindex]");
		if (!focuses || editor === undefined || element === null || frame === null || around == null) return;
		let pressed = false;
		const take = () => {
			if (!pressed && (document.activeElement === around || document.activeElement === frame)) editor.focus();
		};
		const press = (event: PointerEvent) => {
			pressed = event.target instanceof Node && element.contains(event.target);
		};
		const release = () => {
			pressed = false;
		};
		take();
		const stop = new AbortController();
		const { signal } = stop;
		around.addEventListener("focus", take, { signal });
		frame.addEventListener("focus", take, { signal });
		window.addEventListener("pointerdown", press, { capture: true, signal });
		window.addEventListener("pointerup", release, { capture: true, signal });
		window.addEventListener("pointercancel", release, { capture: true, signal });
		return () => stop.abort();
	}, [area, editor, focuses]);
}

/** A click on the pane's tab gives Neovim the keyboard; Pi leaves it on the tab. A drag of the tab brings no click. */
function useFocusFromTab(parts: Session, editor: Editor | undefined, focuses: boolean): void {
	useEffect(() => {
		if (!focuses || editor === undefined) return;
		const click = (event: MouseEvent) => {
			// Without a count it comes from a key.
			if (event.detail === 0 || event.button !== 0 || !(event.target instanceof Element)) return;
			if (event instanceof PointerEvent && event.pointerType === "touch") return;
			const tab = event.target.closest('[role="tab"]')?.closest("[data-pane-tab]");
			if (tab?.getAttribute("data-pane-tab") !== PANE || !parts.tabs()?.area.current?.contains(tab)) return;
			// Where there is no Neovim, nothing takes keys.
			const { kind } = editor.view().phase;
			if (kind !== "stopped" && kind !== "ended" && kind !== "died") editor.focus();
		};
		document.addEventListener("click", click);
		return () => document.removeEventListener("click", click);
	}, [parts, editor, focuses]);
}

/** The pane's tab in the session's area. */
const PANE = "side:jl.neovim.pane";
/** Refusals that trying again wouldn't change. */
const FINAL: ReadonlySet<string> = new Set(["forbidden", "not_found", "invalid"]);
/** The page's address says it is on the machine Pi runs on. */
const HERE: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

const OPENING: EditorView = {
	phase: { kind: "opening" },
	slow: false,
	ctrl: false,
	copy: undefined,
	stuck: false,
	unsaved: 0,
};
const opening = () => OPENING;
const NOTHING = () => () => {};

/** A path of the page's own origin, or a whole address, as a socket's. */
function socketUrl(url: string): string {
	const whole = new URL(url, window.location.href);
	whole.protocol = whole.protocol.replace("http", "ws");
	return whole.href;
}

const isVisible = () => !document.hidden;

function onVisibility(changed: () => void): () => void {
	document.addEventListener("visibilitychange", changed);
	return () => document.removeEventListener("visibilitychange", changed);
}

const COARSE = "(pointer: coarse)";

/** A finger is the main pointer. */
function useTouch(): boolean {
	return useSyncExternalStore(
		(changed) => {
			const query = matchMedia(COARSE);
			query.addEventListener("change", changed);
			return () => query.removeEventListener("change", changed);
		},
		() => matchMedia(COARSE).matches,
	);
}
