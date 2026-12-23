// The page facet: a Quote pill above a selection in a conversation's transcript; pressed, a card right below the
// selection shows what is quoted and takes a message, and Enter adds the quote and the message to the conversation's
// composer; Cmd+Enter (Ctrl+Enter) sends them too, steering a working agent, and Option+Enter (Alt+Enter) queues
// them, kept until the agent's run ended, as the composer's own Send and Queue do.
//
// It is a part of every composer (`controls`, drawing nothing beside Send), so it knows its composer and can insert
// into it; it shows for a selection inside the transcript its composer stands with: the two share the conversation's
// view, the drop zone `AttachDrop` (`[data-attach-drop]`), in the session's view, the coding app's frame and a
// subagent's pane alike. And for a selection in the Changes pane (the vcs plugin's diffs) of the coding app's frame it
// stands in, when it is the composer that pane quotes into (`composerFor`): the one last used there, else the main
// conversation's. That composer also shows a bar over the pane while files are picked there (`file-picks.ts`, its
// checks put in by a page hold): Quote opens the same card at the bar, quoting the files' paths. Another page hold puts
// the button into the pane's head that expands or collapses all its files (`pane-tools.tsx`), and one draws the pane as
// one list, its file tree with each diff under its row (`inline-tree.ts`).
//
// A selection made with a finger has the phone's own menu and handles around it: its pill stands below them
// (`touch-place.ts`), follows the selection alone (a phone tells no page of a finger on a handle), and opens the card
// as the finger lifts, whatever the phone does to the selection then. A phone shows Changes in the chat's place, so there
// the pill quotes into the chat behind it (`composerFor`), and the person stays in Changes.
//
// The card is one everywhere: under a diff's lines it stands among them and the rest moves down (`noteHost`), else, and
// always by touch, it floats below the words: over the page it can keep clear of the keyboard, whatever scrolls. What it holds is kept as a draft is (`kept-note.ts`): it is there while its note is, whatever
// draws the page anew. Adding never takes the focus to the message box: several quotes are collected, one by one.
//
// Another plugin can have a part of its own quoted from (`REGION`), and offer lines a person picked there (`PICKED`).

import { Composer } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, pageHold, slotOf, useHost, useKeyMatch, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type CSSProperties,
	type ReactNode,
	type TouchEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { changesQuote, type DiffWords, type Quote, wordsQuote } from "./diff-markdown.ts";
import {
	FilePicksHold,
	filesMarkdown,
	pickedInOrder,
	picksOf,
	picksVersion,
	setPicks,
	subscribePicks,
} from "./file-picks.ts";
import { BAR_GAP, FilesBar } from "./files-bar.tsx";
import { InlineTreeHold } from "./inline-tree.ts";
import { boxKey, KeptNotes } from "./kept-note.ts";
import { messages } from "./messages.ts";
import { PaneToolsHold } from "./pane-tools.tsx";
import { CHANGES, COMMIT_ASKED, COMMIT_MARK, FRAME, PICKED, PICKED_IN, QUOTED, REGION } from "./places.ts";
import { quoteSelectionPlugin } from "./plugin.ts";
import { type CardPlace, QuoteCard } from "./quote-card.tsx";
import { FormatQuoteIcon } from "./quote-icon.tsx";
import { blockquote } from "./quote-markdown.ts";
import { ignoreSecondTap, OPENING_MS, spotBefore } from "./second-tap.ts";
import styles from "./selection-quote.module.css";
import type { Then } from "./then.ts";
import { touch, workedByFinger } from "./touch.ts";
import { type Box, cardTop, pickPlace, TOUCH_PILL, touchPlace } from "./touch-place.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: quoteSelectionPlugin.id("quote"), component: SelectionQuote });
	pageHold(self, InlineTreeHold);
	pageHold(self, FilePicksHold);
	pageHold(self, PaneToolsHold);
	self.contribute(Translations, messages.translations);
});

/**
 * What shows: nothing, the pill over a selection, or the card quoting a selection (right under it) or the files picked
 * in a Changes pane (at its bar). `region` is what is quoted lies in, whose bounds hold the pill and the card: a
 * transcript's scroller, or the Changes pane.
 */
type Shown =
	| { readonly kind: "none" }
	| {
			readonly kind: "offer";
			readonly range: Range;
			readonly region: Region;
			readonly at: PillPlace;
			readonly finger: boolean;
			/** How many lines were picked; none for words selected. */
			readonly lines: number | undefined;
	  }
	| {
			/** The card: what it holds is the box's kept note (`kept-note.ts`). */
			readonly kind: "compose";
			/** What it quotes; none for one found again. */
			readonly from: From | undefined;
			readonly region: Region;
			/** The words' places, to mark them. */
			readonly marks: readonly Range[];
			/** Where it stands: among a diff's lines, in `host`; else over the page. */
			readonly at: CardPlace | { readonly host: HTMLElement };
			/** Whether a press opened it: its field takes the focus then. */
			readonly opened: boolean;
	  };

/** What the card quotes: the words of a selection, or the files picked in a Changes pane. */
type From =
	| {
			readonly kind: "text";
			readonly range: Range;
			/** Whether a finger selected them. */
			readonly finger: boolean;
	  }
	| { readonly kind: "files"; readonly pane: Element };

/** Where a selection is quoted from: a transcript beside the composer, a Changes pane quoting into it, or another plugin's part. */
type Region = { readonly kind: "transcript" | "changes" | "part"; readonly element: Element };

/**
 * The pill's place: its centre's x, its top, and where it stands: above the selection (its arrow points down), below it
 * (up), or apart from it (no arrow).
 */
type PillPlace = { readonly x: number; readonly top: number; readonly side: "above" | "below" | "apart" };
const NONE: Shown = { kind: "none" };

/** The pill's height and the gap to the selection, in pixels. */
const PILL = 34;
const GAP = 10;
/** How close to the transcript's sides the pill's centre may come. */
const SIDE = 56;
/** The card's widest, and the room it wants below the selection before it goes above. */
const CARD_WIDTH = 460;
const CARD_ROOM = 190;
/** How long (ms) a quote added to a chat out of sight is told of. */
const TOLD_MS = 2200;
/** How long a selection made with a finger rests before its pill shows: not while a handle is dragged. */
const SETTLE_MS = 250;
/** That, once the pill went for a moving handle twice within `AGAIN_MS`: it doesn't come and go. */
const SETTLE_AGAIN_MS = 700;
const AGAIN_MS = 2500;
/** The highlight that keeps the quoted words marked while the card has the focus. */
const HIGHLIGHT = "jl-quote-selection";

/**
 * The composer's Queue (the transcript plugin's command `pi.transcript.queue`), by its name only: `useKeyMatch` answers
 * from the keys the person has for it, so a queue is pressed in the composer only while the press made matches them.
 */
const COMPOSER_QUEUE: Command<unknown> = {
	id: "pi.transcript.queue",
	title: messages.message("hintQueue"),
};

/** The composer's part: a mark where the composer is, and the pill or the card beside a selection in its transcript. */
export function SelectionQuote({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const draft = Composer.useActions();
	const note = slotOf(useHost(), KeptNotes, boxKey(where));
	const kept = useSyncExternalStore(note.subscribe, note.read, note.read);
	const keeps = useRef(note);
	keeps.current = note;
	const isQueue = useKeyMatch(COMPOSER_QUEUE);
	const mark = useRef<HTMLSpanElement>(null);
	const [shown, setShown] = useState<Shown>(NONE);
	const current = useRef(shown);
	current.current = shown;
	// While a finger is on the pill it stays as it is: the phone may drop the selection before the finger lifts.
	const pressed = useRef(false);
	// Lines picked in another plugin's part, offered like a selection.
	const picked = useRef<Range>(undefined);
	// Whether a quote was just added to a chat out of sight.
	const [told, setTold] = useState(false);
	useEffect(() => {
		if (!told) return;
		const timer = setTimeout(() => setTold(false), TOLD_MS);
		return () => clearTimeout(timer);
	}, [told]);
	// Whether the card stands under the sidebar or a sheet, out of sight until that goes.
	const [behind, setBehind] = useState(false);
	const tabs = useSessionTabs();
	const tab = tabs?.shown;
	const again = useRef<() => void>(undefined);
	// Another tab came to the front: what showed over the one before goes with it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `tab` is when, not what.
	useEffect(() => {
		again.current?.();
		// The files' bar goes by what is in sight now.
		setLayout((count) => count + 1);
	}, [tab]);
	// The card is there while its note is: one found with no card is another session's visit, a reload or a plugin's ago,
	// and shows again, without the keyboard.
	const noted = kept !== null;
	const shownFor = useRef(note);
	useLayoutEffect(() => {
		const now = current.current;
		if (now.kind === "compose" && noted && shownFor.current === note) return;
		shownFor.current = note;
		if (noted) setShown(foundAgain(mark.current));
		else if (now.kind === "compose") setShown(NONE);
	}, [noted, note]);
	// Its place among a diff's lines goes with it.
	const host = shown.kind === "compose" && "host" in shown.at ? shown.at.host : undefined;
	useEffect(() => () => host?.remove(), [host]);
	// The files picked in a Changes pane this composer quotes into, read at each change of the picks.
	useSyncExternalStore(subscribePicks, picksVersion);
	const pickedPane = pickedPaneOf(mark.current);
	const [, setLayout] = useState(0);
	useEffect(() => {
		if (pickedPane === undefined) return;
		// The bar stands over the pane's bottom: drawn again as the pane changes its size.
		const observer = new ResizeObserver(() => setLayout((count) => count + 1));
		observer.observe(pickedPane);
		// And as the pane starts or ends to offer committing, its card in the bar's place.
		const marks = new MutationObserver(() => setLayout((count) => count + 1));
		marks.observe(pickedPane, { attributeFilter: [COMMIT_MARK], subtree: true });
		return () => {
			observer.disconnect();
			marks.disconnect();
		};
	}, [pickedPane]);
	useEffect(() => {
		// While a pointer is down the selection is being made: the pill waits for it to end.
		let held = false;
		// A selection made with a finger is followed by its own changes: it may be at rest or not with no word of a pointer.
		let settling = false;
		// What it was at its last change told of: a scroll may come between a change and its event.
		let known: Range | undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let gone = Number.NEGATIVE_INFINITY;
		let rest = SETTLE_MS;
		let frame = 0;
		const place = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				const now = current.current;
				// Writing a message: the card stays with its words while the page's selection goes elsewhere.
				if (now.kind === "compose") {
					// What it stood in is gone, or went to the back (a phone's Back): it goes on over the message box.
					const gone = !now.region.element.isConnected || ("host" in now.at && !now.at.host.isConnected);
					const scope = scopeOf(mark.current);
					if (gone || (!shows(now.region.element) && scope !== null && shows(scope)))
						return setShown(foundAgain(mark.current));
					const bounds = now.region.element.getBoundingClientRect();
					const inside = "host" in now.at;
					setBehind(
						!inside &&
							(!shows(now.region.element) ||
								isUnder(now.region, (bounds.left + bounds.right) / 2, bounds.top + 1)),
					);
					if (inside) return;
					const at = cardPlace(now.from, now.region, mark.current);
					return setShown({ ...now, at });
				}
				if (pressed.current) return;
				const late = byFinger && (known === undefined || !isSelected(known));
				setShown(
					held || settling || (late && picked.current === undefined)
						? NONE
						: offered(mark.current, picked.current),
				);
			});
		};
		again.current = place;
		const changed = () => {
			clearTimeout(timer);
			settling = false;
			byFinger = fingerLast ?? fingersOnly();
			const selection = document.getSelection();
			if (selection?.isCollapsed === false) picked.current = undefined;
			known = selection === null || selection.rangeCount === 0 ? undefined : selection.getRangeAt(0).cloneRange();
			const now = current.current;
			if (byFinger && !(now.kind === "offer" && isSelected(now.range))) {
				settling = true;
				if (selection?.isCollapsed !== false) gone = Number.NEGATIVE_INFINITY;
				else if (now.kind === "offer") {
					rest = performance.now() - gone < AGAIN_MS ? SETTLE_AGAIN_MS : SETTLE_MS;
					gone = performance.now();
				} else if (gone === Number.NEGATIVE_INFINITY) rest = SETTLE_MS;
				timer = setTimeout(() => {
					settling = false;
					place();
				}, rest);
			}
			place();
		};
		const down = (event: PointerEvent) => {
			noteUsed(event.target);
			if (event.target instanceof Element && event.target.closest("[data-quote-selection]") !== null) return;
			fingerLast = event.pointerType !== "mouse";
			pressed.current = false;
			held = !fingerLast;
			// A finger may be about to scroll: a tap closes the card, as it lifts.
			if (!fingerLast) leave();
			place();
		};
		/** A press beside the card: one with nothing written goes; with a message written it stays. */
		const leave = () => {
			const now = current.current;
			if (now.kind !== "compose" || keeps.current.read()?.message.trim() !== "") return;
			keeps.current.remove();
			picked.current = undefined;
			now.region.element.dispatchEvent(new CustomEvent(QUOTED));
		};
		const up = (event: PointerEvent) => {
			held = false;
			const own = event.target instanceof Element && event.target.closest("[data-quote-selection]") !== null;
			if (event.type === "pointerup" && fingerLast === true && !own) leave();
			place();
		};
		const focused = (event: FocusEvent) => {
			noteUsed(event.target);
			moved();
		};
		// The sidebar, a sheet or a menu may have come over what shows, or gone from it.
		const moved = () => {
			if (current.current.kind !== "none" || document.getSelection()?.isCollapsed === false) place();
		};
		const pick = (event: Event) => {
			const range = (event as CustomEvent<{ range: Range | null }>).detail.range;
			if (range !== null && partOf(range, mark.current) === undefined) return;
			picked.current = range ?? undefined;
			place();
		};
		const overlays = new MutationObserver(moved);
		overlays.observe(document.body, { childList: true });
		const viewport = window.visualViewport;
		document.addEventListener("selectionchange", changed);
		document.addEventListener(PICKED, pick);
		document.addEventListener("pointerdown", down, true);
		document.addEventListener("pointerup", up, true);
		document.addEventListener("pointercancel", up, true);
		document.addEventListener("focusin", focused, true);
		document.addEventListener("transitionend", moved, true);
		window.addEventListener("scroll", place, true);
		window.addEventListener("resize", place);
		viewport?.addEventListener("resize", place);
		viewport?.addEventListener("scroll", place);
		return () => {
			again.current = undefined;
			cancelAnimationFrame(frame);
			clearTimeout(timer);
			document.removeEventListener("selectionchange", changed);
			document.removeEventListener(PICKED, pick);
			document.removeEventListener("pointerdown", down, true);
			document.removeEventListener("pointerup", up, true);
			document.removeEventListener("pointercancel", up, true);
			document.removeEventListener("focusin", focused, true);
			document.removeEventListener("transitionend", moved, true);
			overlays.disconnect();
			window.removeEventListener("scroll", place, true);
			window.removeEventListener("resize", place);
			viewport?.removeEventListener("resize", place);
			viewport?.removeEventListener("scroll", place);
		};
	}, []);
	// The quoted words stay marked while the card shows: its field takes the page's selection.
	const composing = shown.kind === "compose" ? shown.marks : undefined;
	useEffect(() => {
		const highlights = globalThis.CSS?.highlights;
		if (composing === undefined || highlights === undefined) return;
		highlights.set(HIGHLIGHT, new Highlight(...composing));
		return () => {
			highlights.delete(HIGHLIGHT);
		};
	}, [composing]);
	/** Opens the card on `quote`, in the press this is called in: a phone's keyboard comes only then. */
	const compose = (from: From, region: Region, { markdown, excerpt, marks }: Quote) => {
		// One with words waits already (files are quoted while it does): it goes to the draft first.
		const waiting = note.read();
		if (waiting !== null && waiting.message.trim() !== "" && !move(waiting.message)) return;
		// By touch never among the lines: the keyboard, up only after the focus, would cover it there.
		const among = from.kind === "text" && region.kind !== "transcript" && !workedByFinger(from.finger);
		const host = among ? noteHost(marks) : undefined;
		note.set({ markdown, excerpt, message: "" });
		shownFor.current = note;
		setBehind(false);
		setTold(false);
		const at = host === undefined ? cardPlace(from, region, mark.current) : { host };
		setShown({ kind: "compose", from, region, marks, at, opened: true });
	};
	/** Opens the card for the words the pill `pill` stands at. */
	const open = (pill: Element) => {
		if (shown.kind !== "offer") return;
		const words: DiffWords = { before: t("beforeChange") };
		const quote = shown.region.kind === "transcript" ? wordsQuote(shown.range) : changesQuote(shown.range, words);
		if (quote.markdown === "") return setShown(NONE);
		// The phone's menu and handles go with the selection; the words stay marked by the highlight.
		if (shown.finger) document.getSelection()?.removeAllRanges();
		// The second of a double tap would be a tap beside the card, which closes it, or land on its buttons.
		if (touch()) ignoreSecondTap(spotBefore(pill), OPENING_MS);
		compose({ kind: "text", range: shown.range, finger: shown.finger }, shown.region, quote);
	};
	/**
	 * A finger lifted off the pill opens the card: a phone may answer that tap with its selection and give no click. The
	 * click is held back, which would come down on the card.
	 */
	const lifted = (event: TouchEvent<HTMLButtonElement>) => {
		pressed.current = false;
		const touch = event.changedTouches[0];
		if (touch === undefined || !event.cancelable) return;
		event.preventDefault();
		if (holds(event.currentTarget.getBoundingClientRect(), touch.clientX, touch.clientY)) open(event.currentTarget);
	};
	/** Opens the card at the bar, quoting the files picked in `pane` as a list of their paths. */
	const openFiles = (pane: Element) => {
		const paths = pickedInOrder(pane);
		if (paths.length === 0) return;
		const names = paths.map((path) => path.slice(path.lastIndexOf("/") + 1)).join(", ");
		const quote: Quote = {
			markdown: filesMarkdown(pane, paths),
			excerpt: `${t("filesCount", paths.length)}: ${names}`,
			marks: [],
		};
		compose({ kind: "files", pane }, { kind: "changes", element: pane }, quote);
	};
	/** What was quoted is in the composer: it is no longer picked or selected, and what `then` says follows. */
	const added = (from: From | undefined, then: Then) => {
		const scope = scopeOf(mark.current);
		setShown(NONE);
		// Quoted, the files are no longer picked; the words no longer selected.
		if (from?.kind === "files") setPicks(from.pane, new Set());
		else document.getSelection()?.removeAllRanges();
		letGo();
		if (then === "add") return setTold(scope !== null && !shows(scope));
		const go = () => {
			// Send's menu (Steer, Queue) is there only in a session: outside one a send starts one, nothing to queue behind.
			if (scope !== null) send(scope, then, { isQueue, menu: where.session !== undefined });
		};
		if (scope === null || tabs === undefined || shows(scope)) return go();
		// Sent from Changes in the chat's place: the chat comes to the front, where the message went.
		const pane =
			scope.closest("[data-coding-view]")?.getAttribute("data-coding-view") ??
			tabs.views.find((view) => view.kind === "transcript")?.pane;
		const view = tabs.views.find((one) => one.pane === pane);
		if (view === undefined) return;
		tabs.show(view.pane);
		whenShown(scope, go);
	};
	/**
	 * Moves the card's quote with its `message` to the end of the draft. The note goes only once the draft has it, and
	 * nothing goes twice.
	 */
	const move = (message: string): boolean => {
		const now = note.read();
		if (now === null) return false;
		// A quote is a paragraph of its own: after the draft's words, a blank line first; the message after it.
		const before = isBlank(draft.getValue()) ? "" : "\n\n";
		const text = `${before}${blockquote(now.markdown)}\n\n${message.trim()}`;
		if (!draft.insert(text, { at: "end" })) return false;
		note.remove();
		return true;
	};
	/** The card is done: the picks in the part it quotes from go. */
	const quoted = (region: Region) => {
		picked.current = undefined;
		region.element.dispatchEvent(new CustomEvent(QUOTED));
	};
	let popup: ReactNode = null;
	if (shown.kind === "offer") {
		const style: CSSProperties = { left: shown.at.x, top: shown.at.top };
		popup = (
			<button
				className={styles.pill}
				data-finger={shown.finger ? "" : undefined}
				data-quote-selection=""
				data-side={shown.at.side}
				// Keeps the selection and the focus where they are until the press.
				onMouseDown={(event) => event.preventDefault()}
				onPointerDown={(event) => event.preventDefault()}
				onClick={(event) => open(event.currentTarget)}
				onTouchCancel={() => {
					pressed.current = false;
				}}
				onTouchEnd={lifted}
				onTouchStart={() => {
					pressed.current = true;
				}}
				style={style}
				type="button"
			>
				<FormatQuoteIcon size={18} />
				<span>{shown.lines === undefined ? t("quote") : t("quoteLines", shown.lines)}</span>
			</button>
		);
	} else if (shown.kind === "compose" && kept !== null) {
		const { from, region, at, opened } = shown;
		popup = (
			<QuoteCard
				at={"host" in at ? undefined : at}
				behind={behind}
				excerpt={kept.excerpt}
				key={kept.markdown}
				message={kept.message}
				onAdd={(message, then) => {
					if (!move(message)) return;
					quoted(region);
					added(from, then);
				}}
				onCancel={() => {
					note.remove();
					quoted(region);
					letGo();
				}}
				onWrite={(message) => {
					note.set((now) => now && { ...now, message });
					again.current?.();
				}}
				opened={opened}
			/>
		);
	}
	// The files' bar, but while the card quotes them.
	const committer = pickedPane?.querySelector(`[${COMMIT_MARK}]`);
	const filesOpen = shown.kind === "compose" && shown.from?.kind === "files";
	const bar =
		pickedPane === undefined || filesOpen || committer?.getAttribute(COMMIT_MARK) === "open" ? null : (
			<FilesBar
				count={picksOf(pickedPane).size}
				onClear={() => setPicks(pickedPane, new Set())}
				onCommit={
					committer == null
						? undefined
						: () => {
								const paths = pickedInOrder(pickedPane);
								committer.dispatchEvent(new CustomEvent(COMMIT_ASKED, { detail: { paths } }));
							}
				}
				onQuote={() => openFiles(pickedPane)}
				pane={pickedPane}
			/>
		);
	return (
		<>
			<span className={styles.mark} data-quote-selection-mark="" hidden ref={mark} />
			{popup === null ? null : createPortal(popup, host ?? document.body)}
			{told
				? createPortal(
						<div className={styles.told} role="status">
							{t("added")}
						</div>,
						document.body,
					)
				: null}
			{bar}
		</>
	);
}

/** How many frames the send waits at most for the composer to show what was added, and for Send's menu to open. */
const SEND_FRAMES = 30;
const MENU_FRAMES = 30;
/** While set on the page's root, Send's menu, opened by the card to pick Queue, is not seen (the module's CSS). */
const QUEUEING = "data-quote-selection-queueing";
/** How long Send's menu stays unseen after Queue was picked: while it closes. */
const MENU_CLOSING_MS = 400;

/**
 * Sends all the composer in `scope` holds, as a person would, to whom chat mode says: `steer` presses Send, which
 * steers a working agent; `queue` presses the composer's Queue (`queue`). Send is disabled while the composer is empty
 * (and Stop stands in its place while the agent works with nothing written), so it waits for the composer to render
 * what was just added.
 */
function send(scope: Element, then: "steer" | "queue", composer: QueueWays, frames = SEND_FRAMES): void {
	requestAnimationFrame(() => {
		const button = scope.querySelector<HTMLButtonElement>("[data-composer-send]");
		if (button === null || button.disabled || button.getAttribute("aria-disabled") === "true") {
			if (frames > 0) send(scope, then, composer, frames - 1);
			return;
		}
		if (then === "steer") button.click();
		else queue(scope, button, composer);
	});
}

/** How the composer can be made to queue: whether a press is its Queue key, and whether its Send has a menu. */
type QueueWays = { readonly isQueue: (event: globalThis.KeyboardEvent) => boolean; readonly menu: boolean };

/**
 * Queues all the composer holds (the agent's `followUp`), as the composer's own Queue does; a composer part has no
 * submit of its own, so it is pressed. First by its key: an Option+Enter (Alt+Enter) dispatched in the composer's text,
 * which its key handler takes when that is the person's Queue key (it is by default), not while a list at the caret
 * would take the key first. Else by Send's menu, opened as a right click opens it and unseen, picking Queue: any
 * keys, a touch screen alike. Outside a session Send has no menu and nothing to queue behind: Send is pressed.
 */
function queue(scope: Element, button: HTMLButtonElement, { isQueue, menu }: QueueWays): void {
	const text = scope.querySelector("[data-composer-field] [role='textbox']");
	const press = new globalThis.KeyboardEvent("keydown", {
		key: "Enter",
		code: "Enter",
		altKey: true,
		bubbles: true,
		cancelable: true,
	});
	if (text !== null && !text.hasAttribute("data-popup-open") && isQueue(press)) {
		text.dispatchEvent(press);
		// Taken: the composer queued it (its handler holds the key back as it sends).
		if (press.defaultPrevented) return;
	}
	if (!menu) {
		button.click();
		return;
	}
	pickQueue(button);
}

/**
 * Opens Send's menu by a right click on Send and picks Queue in it, the menu unseen meanwhile. Not opened within
 * `MENU_FRAMES`, the message stays in the composer, not sent: Send would steer instead.
 */
function pickQueue(button: HTMLButtonElement): void {
	const root = document.documentElement;
	root.setAttribute(QUEUEING, "");
	const done = () => setTimeout(() => root.removeAttribute(QUEUEING), MENU_CLOSING_MS);
	const box = button.getBoundingClientRect();
	button.dispatchEvent(
		new MouseEvent("contextmenu", {
			bubbles: true,
			cancelable: true,
			button: 2,
			buttons: 2,
			clientX: box.left + box.width / 2,
			clientY: box.top + box.height / 2,
		}),
	);
	const pick = (frames: number) =>
		requestAnimationFrame(() => {
			const item = document.querySelector<HTMLElement>(
				"[data-composer-send-menu] [data-composer-send-as='followUp']",
			);
			if (item !== null) {
				item.click();
				done();
			} else if (frames > 0) pick(frames - 1);
			else done();
		});
	pick(MENU_FRAMES);
}

/** The conversation's view the composer at `mark` stands in: its transcript and itself. */
function scopeOf(mark: Element | null): Element | null {
	return mark?.closest("[data-attach-drop]") ?? null;
}

/** What a person writes in: a selection there is theirs to edit, not to quote. */
const EDITABLE = "textarea, input, [contenteditable]:not([contenteditable='false'])";

/**
 * The conversation's view (`[data-attach-drop]`) a person last pressed or focused in: a Changes pane quotes into its
 * composer while it is in the pane's frame. One for the page, every composer's part noting it.
 */
let lastUsed: Element | undefined;

function noteUsed(target: EventTarget | null): void {
	const scope = target instanceof Element ? target.closest("[data-attach-drop]") : null;
	if (scope !== null) lastUsed = scope;
}

/** Whether the pointer pressed last was a finger (or a pen), and whether the selection was made with one. */
let fingerLast: boolean | undefined;
let byFinger = false;

/** Whether this device has a touch screen and nothing finer: what a selection is made with before any press. */
function fingersOnly(): boolean {
	return matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
}

/** How many frames a tab gets at most to come to the front. */
const SHOW_FRAMES = 60;

/** Runs `then` once `element` shows; never where it doesn't come to: what was added stays in its composer. */
function whenShown(element: Element, then: () => void, frames = SHOW_FRAMES): void {
	requestAnimationFrame(() => {
		if (shows(element)) then();
		else if (frames > 0) whenShown(element, then, frames - 1);
	});
}

/** Where `range` is quoted from by the composer at `mark`: its own transcript, or a Changes pane quoting into it. */
function regionOf(range: Range, mark: Element | null): Region | undefined {
	const scope = scopeOf(mark);
	const transcript = Array.from(scope?.querySelectorAll("[data-transcript]") ?? []).find((one) =>
		one.contains(range.commonAncestorContainer),
	);
	const part = partOf(range, mark);
	if (part !== undefined) return editing(range) ? undefined : { kind: "part", element: part };
	if (transcript !== undefined)
		return { kind: "transcript", element: transcript.querySelector("[data-transcript-scroller]") ?? transcript };
	const changes = elementOf(range.commonAncestorContainer)?.closest(CHANGES);
	if (changes == null || mark === null || editing(range)) return undefined;
	const frame = changes.closest(FRAME);
	return frame !== null && composerFor(frame, byFinger) === mark ? { kind: "changes", element: changes } : undefined;
}

/** Another plugin's part (`REGION`) that `range` lies in, beside the composer at `mark`. */
function partOf(range: Range, mark: Element | null): Element | undefined {
	const part = elementOf(range.commonAncestorContainer)?.closest(REGION);
	return part != null && scopeOf(mark)?.contains(part) === true ? part : undefined;
}

/** The card of a note found with no words it stands at: over the message box at `mark`, at the transcript's foot. */
function foundAgain(mark: Element | null): Shown {
	const scope = scopeOf(mark);
	const element = scope?.querySelector("[data-transcript-scroller]") ?? scope ?? document.body;
	const region: Region = { kind: "transcript", element };
	return {
		kind: "compose",
		from: undefined,
		region,
		marks: [],
		at: cardPlace(undefined, region, mark),
		opened: false,
	};
}

/**
 * A place for the card among a diff's lines, under the last of the quoted ones (`marks`), or under another part's own
 * block (`data-quote-after`): what follows moves down. None where they lie in neither.
 */
function noteHost(marks: readonly Range[]): HTMLElement | undefined {
	const last = marks.at(-1);
	const element = last === undefined ? null : elementOf(last.endContainer);
	const row = element?.closest("[data-vcs-diff] [data-change]");
	const split = row?.closest("[data-vcs-diff]")?.getAttribute("data-vcs-diff") === "split";
	const under = (split ? row?.parentElement : row) ?? element?.closest("[data-quote-after]");
	if (under == null) return undefined;
	const host = document.createElement("div");
	host.setAttribute("data-quote-host", "");
	under.after(host);
	return host;
}

/** Whether a draft holds nothing: no words, no file. */
function isBlank(value: readonly unknown[]): boolean {
	return value.every((part) => typeof part === "string" && part.trim() === "");
}

/** Takes the focus from what has it, and with it a phone's keyboard. */
function letGo(): void {
	if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

/**
 * The Changes pane of the composer at `mark`'s frame with files picked, if that composer is the one it quotes into; worked
 * by touch the one behind it, too: a phone shows Changes in the chat's place.
 */
function pickedPaneOf(mark: Element | null): Element | undefined {
	const frame = mark?.closest(FRAME);
	if (frame == null) return undefined;
	const pane = Array.from(frame.querySelectorAll(PICKED_IN)).find((one) => picksOf(one).size > 0 && shows(one));
	return pane !== undefined && composerFor(frame, touch()) === mark ? pane : undefined;
}

/**
 * The composer a Changes pane in `frame` quotes into, by its part's mark: of those showing there, the one whose
 * conversation was last used, else the main conversation's (not in a subagent's pane), else the first. With none
 * showing and `behind` set, one behind the pane, by the same order: a phone shows one of the frame's views at a time.
 */
function composerFor(frame: Element, behind = false): Element | undefined {
	const all = Array.from(frame.querySelectorAll("[data-quote-selection-mark]")).filter(
		(mark) => scopeOf(mark) !== null,
	);
	const showing = all.filter((mark) => shows(scopeOf(mark) ?? mark));
	const marks = showing.length === 0 && behind ? all : showing;
	return (
		marks.find((mark) => lastUsed !== undefined && scopeOf(mark) === lastUsed) ??
		marks.find((mark) => mark.closest("[data-subagents-pane]") === null) ??
		marks[0]
	);
}

/** Whether `element` is drawn: not in a hidden pane or tab. */
function shows(element: Element): boolean {
	return typeof element.checkVisibility === "function"
		? element.checkVisibility()
		: element.getClientRects().length > 0;
}

/** Whether `range` lies in, or around, a field a person writes in (a comment's draft). */
function editing(range: Range): boolean {
	if (elementOf(range.commonAncestorContainer)?.closest(EDITABLE) != null) return true;
	const active = document.activeElement;
	if (active === null) return false;
	return active.matches(EDITABLE) && range.intersectsNode(active);
}

function elementOf(node: Node): Element | null {
	return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

/** Whether `range` is what the page has selected now. */
function isSelected(range: Range): boolean {
	const selection = document.getSelection();
	if (selection === null || selection.rangeCount === 0) return false;
	const now = selection.getRangeAt(0);
	return (
		now.startContainer === range.startContainer &&
		now.startOffset === range.startOffset &&
		now.endContainer === range.endContainer &&
		now.endOffset === range.endOffset
	);
}

function holds(box: Box, x: number, y: number): boolean {
	return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/**
 * What a person sees of `region` on a phone: out of its safe areas (the padding of the part's `mark`), above its
 * keyboard, and within what a zoomed page shows.
 */
function visibleOf(region: Region, mark: Element | null): Box {
	const bounds = region.element.getBoundingClientRect();
	const view = window.visualViewport;
	const left = view?.offsetLeft ?? 0;
	const top = view?.offsetTop ?? 0;
	const safe = mark === null ? undefined : getComputedStyle(mark);
	const inset = (side: string | undefined) => Number.parseFloat(side ?? "") || 0;
	return {
		left: Math.max(bounds.left, left, inset(safe?.paddingLeft)),
		top: Math.max(bounds.top, top, inset(safe?.paddingTop)),
		right: Math.min(bounds.right, left + (view?.width ?? innerWidth), innerWidth - inset(safe?.paddingRight)),
		bottom: Math.min(bounds.bottom, top + (view?.height ?? innerHeight), innerHeight - inset(safe?.paddingBottom)),
	};
}

/**
 * What stands over the lower part of `region` and is not to be covered. In a transcript: what is above the composer
 * beside `mark` (the row over the transcript's edge by its buttons, as the rest of it is empty; a notice whole). In a
 * Changes pane: the bar while files are picked.
 */
function controlsOf(region: Region, mark: Element | null): Box[] {
	if (region.kind === "part") return [];
	if (region.kind === "changes")
		return Array.from(document.querySelectorAll("[role='toolbar'][data-quote-selection]"), boxOf);
	const scope = scopeOf(mark);
	return Array.from(scope?.querySelectorAll("[data-main-foot] > *") ?? [])
		.flatMap((part) =>
			part.getBoundingClientRect().height === 0 || part.querySelector(ROW) !== null
				? Array.from(part.querySelectorAll("button"))
				: [part],
		)
		.filter(shows)
		.map(boxOf);
}

/** Whether something of the page's own (the sidebar, a sheet, a menu) lies over the view of `region` at `x`, `y`. */
function isUnder(region: Region, x: number, y: number): boolean {
	const view = region.element.closest(FRAME) ?? region.element.closest("[data-attach-drop]") ?? region.element;
	const top = document.elementsFromPoint(x, y).find((element) => element.closest("[data-quote-selection]") === null);
	return top !== undefined && !view.contains(top);
}

/** What the row over a transcript's lower edge holds: who is here with Share, the subagents' summary. */
const ROW = "[data-coding-here], [data-subagents-bar]";
/** The button to a transcript's end, over its list. */
const TO_END = "[data-transcript-to-end][data-shown]";

function boxOf(element: Element): DOMRect {
	return element.getBoundingClientRect();
}

function rectsOf(range: Range): DOMRect[] {
	return Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
}

/** The boxes of the lines `picked` in `region`. */
function pickedRows(picked: Range, region: Region): DOMRect[] {
	return Array.from(region.element.querySelectorAll("[data-change]"))
		.filter((row) => picked.intersectsNode(row))
		.map(boxOf)
		.filter((box) => box.height > 0);
}

/**
 * The pill for the current selection, if it lies in the transcript beside the composer at `mark`, or in a Changes pane
 * quoting into it; for the lines `picked` in another plugin's part instead, if there are.
 */
function offered(mark: Element | null, picked: Range | undefined): Shown {
	const selection = document.getSelection();
	const none = selection === null || selection.rangeCount === 0 || selection.isCollapsed;
	if (none && picked === undefined) return NONE;
	const range = picked ?? selection!.getRangeAt(0);
	const lines = picked === undefined ? undefined : picked.cloneContents().querySelectorAll("[data-change]").length;
	const region = regionOf(range, mark);
	const bounds = region?.element.getBoundingClientRect();
	// Lines picked are whole ones: the pill goes to their right end, clear of the starts of the lines around.
	const rects = picked === undefined || region === undefined ? rectsOf(range) : pickedRows(picked, region);
	const first = rects[0];
	const last = rects.at(-1);
	if (region === undefined || bounds === undefined || first === undefined || last === undefined) return NONE;
	if (range.toString().trim() === "") return NONE;
	if (picked !== undefined && touch()) {
		const place = pickPlace({ first, last, visible: visibleOf(region, mark) });
		if (place === undefined || isUnder(region, place.x, place.top + TOUCH_PILL / 2)) return NONE;
		const { below, ...at } = place;
		const side = below ? "below" : "apart";
		return { kind: "offer", range: range.cloneRange(), region, at: { ...at, side }, finger: true, lines };
	}
	if (picked === undefined && byFinger) {
		const visible = visibleOf(region, mark);
		const zoom = window.visualViewport?.scale ?? 1;
		const spare = Array.from(region.element.parentElement?.querySelectorAll(TO_END) ?? [], boxOf);
		const at = touchPlace({ lines: rects, visible, controls: controlsOf(region, mark), spare, zoom });
		if (at === undefined || isUnder(region, at.x, at.top + TOUCH_PILL / 2)) return NONE;
		const side = at.points ? "below" : "apart";
		return {
			kind: "offer",
			range: range.cloneRange(),
			region,
			at: { x: at.x, top: at.top, side },
			finger: true,
			lines,
		};
	}
	if (last.bottom < bounds.top || first.top > bounds.bottom) return NONE;
	// Above the line the selection ended on, where the pointer left it; below it where there is no room above.
	const backward = picked === undefined && isBackward(selection!);
	const end = backward ? first : last;
	let above = true;
	let top = end.top - GAP - PILL;
	if (top < bounds.top) {
		above = false;
		top = end.bottom + GAP;
	}
	top = Math.min(Math.max(top, bounds.top + 4), bounds.bottom - PILL - 4);
	const x = Math.min(Math.max(backward ? end.left : end.right, bounds.left + SIDE), bounds.right - SIDE);
	const side = above ? "above" : "below";
	return { kind: "offer", range: range.cloneRange(), region, at: { x, top, side }, finger: false, lines };
}

/**
 * The card's place over the page: right below the quoted words, lined up with them; above them where there is no room
 * below. For picked files, where their bar stands, over the pane's bottom. Worked by touch, or for words a finger
 * selected, in sight above the keyboard, over the words where it must (`cardTop`); so also with no words to stand at (`from`), at the foot.
 */
function cardPlace(from: From | undefined, region: Region, mark: Element | null): CardPlace {
	const bounds = region.element.getBoundingClientRect();
	const width = Math.min(CARD_WIDTH, bounds.width - 24);
	const middle = bounds.left + (bounds.width - width) / 2;
	const rects = from?.kind === "text" ? rectsOf(from.range) : [];
	const first = rects[0];
	const last = rects.at(-1);
	const finger = workedByFinger(from?.kind === "text" && from.finger);
	if (finger || first === undefined || last === undefined) {
		if (from?.kind === "files" && !touch())
			return { left: middle, width, bottom: window.innerHeight - bounds.bottom + BAR_GAP };
		const visible = visibleOf(region, mark);
		const height = document.querySelector("[data-quote-card]")?.getBoundingClientRect().height ?? CARD_ROOM;
		const view = window.visualViewport;
		const floor = (view?.offsetTop ?? 0) + (view?.height ?? window.innerHeight);
		return { left: middle, width, top: cardTop({ under: last?.bottom, visible, floor, height }) };
	}
	const start = Math.min(...rects.map((rect) => rect.left));
	const left = Math.min(Math.max(start - 12, bounds.left + 12), bounds.right - width - 12);
	if (last.bottom + GAP + CARD_ROOM <= bounds.bottom) return { left, width, top: last.bottom + GAP };
	return { left, width, bottom: window.innerHeight - Math.max(first.top - GAP, bounds.top + CARD_ROOM) };
}

/** Whether `selection` was made from its end toward its start. */
function isBackward(selection: Selection): boolean {
	const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
	if (anchorNode === null || focusNode === null) return false;
	if (anchorNode === focusNode) return focusOffset < anchorOffset;
	return (anchorNode.compareDocumentPosition(focusNode) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
}
