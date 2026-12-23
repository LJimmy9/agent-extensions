// The page facet: a Quote pill above a selection in a conversation's transcript; pressed, the selection stands as a
// Markdown quote in the conversation's own message box, the caret under it, and the person writes on there. It goes in as
// Pi's own Quote puts a selection there (`ComposerHandle.quote`, which only the composer's view gets): a quote on a line
// of its own at the caret, then a new paragraph, then the focus.
//
// It is a part of every composer (`controls`, drawing nothing beside Send), so it knows its composer and can insert
// into it; it shows for a selection inside the transcript its composer stands with: the two share the conversation's
// view, the drop zone `AttachDrop` (`[data-attach-drop]`), in the session's view, the coding app's frame and a
// subagent's pane alike. And for a selection in the Changes pane (the vcs plugin's diffs) of the coding app's frame it
// stands in, when it is the composer that pane quotes into (`composerFor`): the one last used there, else the main
// conversation's. That composer also shows a bar over the pane while files are picked there (`file-picks.ts`, its
// checks put in by a page hold): Quote puts the files' paths into it. Another page hold puts
// the button into the pane's head that expands or collapses all its files (`pane-tools.tsx`), and one draws the pane as
// one list, its file tree with each diff under its row (`inline-tree.ts`).
//
// A selection made with a finger has the phone's own menu and handles around it: its pill stands below them
// (`touch-place.ts`), follows the selection alone (a phone tells no page of a finger on a handle), and quotes as the
// finger lifts, whatever the phone does to the selection then: the focus given in that tap brings the keyboard. A phone
// shows Changes in the chat's place, so there the pill adds the quote to the end of the draft behind it (`composerFor`),
// says so for a moment, and Changes stays in front: several quotes are collected before the chat is opened.
//
// Another plugin can have a part of its own quoted from (`REGION`), and offer lines a person picked there (`PICKED`).

import { announce, Composer } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type CSSProperties,
	type ReactNode,
	type TouchEvent,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { changesQuote, type DiffWords } from "./diff-markdown.ts";
import {
	FilePicksHold,
	filesMarkdown,
	pickedInOrder,
	picksOf,
	picksVersion,
	setPicks,
	subscribePicks,
} from "./file-picks.ts";
import { FilesBar } from "./files-bar.tsx";
import { InlineTreeHold } from "./inline-tree.ts";
import { messages } from "./messages.ts";
import { PaneToolsHold } from "./pane-tools.tsx";
import { CHANGES, COMMIT_ASKED, COMMIT_MARK, FRAME, PICKED, PICKED_IN, QUOTED, REGION } from "./places.ts";
import { quoteSelectionPlugin } from "./plugin.ts";
import { FormatQuoteIcon } from "./quote-icon.tsx";
import { blockquote, gapAfter, selectionMarkdown } from "./quote-markdown.ts";
import { ignoreSecondTap, PILL_MS, spotBefore } from "./second-tap.ts";
import styles from "./selection-quote.module.css";
import { touch } from "./touch.ts";
import { type Box, pickPlace, TOUCH_PILL, touchPlace } from "./touch-place.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: quoteSelectionPlugin.id("quote"), component: SelectionQuote });
	pageHold(self, InlineTreeHold);
	pageHold(self, FilePicksHold);
	pageHold(self, PaneToolsHold);
	self.contribute(Translations, messages.translations);
});

/**
 * What shows: nothing, or the pill over a selection. `region` is what the selection lies in, whose bounds hold the pill: a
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
	  };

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
/** How long a selection made with a finger rests before its pill shows: not while a handle is dragged. */
const SETTLE_MS = 250;
/** That, once the pill went for a moving handle twice within `AGAIN_MS`: it doesn't come and go. */
const SETTLE_AGAIN_MS = 700;
const AGAIN_MS = 2500;

/** How long (ms) a quote added to a draft out of sight is told of, and how close (px) to the sides that may be centred. */
const TOLD_MS = 1800;
const TOLD_SIDE = 100;

/** The composer's part: a mark where the composer is, and the pill beside a selection in its transcript. */
export function SelectionQuote({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const draft = Composer.useActions();
	const mark = useRef<HTMLSpanElement>(null);
	const [shown, setShown] = useState<Shown>(NONE);
	const current = useRef(shown);
	current.current = shown;
	// While a finger is on the pill it stays as it is: the phone may drop the selection before the finger lifts.
	const pressed = useRef(false);
	// Lines picked in another plugin's part, offered like a selection.
	const picked = useRef<Range>(undefined);
	const tabs = useSessionTabs();
	const tab = tabs?.shown;
	// Where a quote was just added to a draft out of sight.
	const [told, setTold] = useState<{ readonly x: number; readonly y: number }>();
	useEffect(() => {
		if (told === undefined) return;
		const timer = setTimeout(() => setTold(undefined), TOLD_MS);
		return () => clearTimeout(timer);
	}, [told]);
	const again = useRef<() => void>(undefined);
	// Another tab came to the front: what showed over the one before goes with it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `tab` is when, not what.
	useEffect(() => {
		again.current?.();
		setTold(undefined);
		// The files' bar goes by what is in sight now.
		setLayout((count) => count + 1);
	}, [tab]);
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
			place();
		};
		const up = () => {
			held = false;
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
	/**
	 * Puts `markdown` as a quote where the draft's caret is, as Pi's own Quote does; behind Changes, where nobody sees the
	 * caret, at the draft's end, after the quotes put there before. Whether the draft took it.
	 */
	const insert = (markdown: string, behind: boolean): boolean => {
		if (markdown === "") return false;
		const text = `${blockquote(markdown)}\n\n`;
		if (!behind) return draft.insert(text, { startLine: true });
		return draft.insert(`${gapAfter(draft.getValue())}${text}`, { at: "end" });
	};
	/** Whether the message box is out of sight: a phone shows Changes in the chat's place. */
	const isBehind = () => {
		const scope = scopeOf(mark.current);
		return scope !== null && !shows(scope);
	};
	/** Says for a moment, in the place of the pressed button at `box`, that a draft out of sight took the quote. */
	const tell = (box: DOMRect) => {
		const x = Math.min(Math.max(box.left + box.width / 2, TOLD_SIDE), window.innerWidth - TOLD_SIDE);
		setTold({ x, y: box.top + box.height / 2 });
		announce(t("added"), document.body);
	};
	/** Quotes the words the pill `pill` stands at. */
	const press = (pill: Element) => {
		if (shown.kind !== "offer") return;
		const { finger, range, region } = shown;
		const words: DiffWords = { before: t("beforeChange") };
		const markdown = region.kind === "transcript" ? selectionMarkdown(range) : changesQuote(range, words);
		const behind = isBehind();
		// Not taken, the selection stays to try again.
		if (!insert(markdown, behind)) return;
		// The phone's menu and handles go with the selection.
		document.getSelection()?.removeAllRanges();
		// The second of a double tap would land on what stands there next: beside the message box it takes the keyboard away.
		if (finger || touch()) ignoreSecondTap(spotBefore(pill), PILL_MS);
		picked.current = undefined;
		setShown(NONE);
		if (behind) tell(pill.getBoundingClientRect());
		// In the press: a phone's keyboard comes only for a focus given then.
		else draft.focus({ at: "caret" });
		region.element.dispatchEvent(new CustomEvent(QUOTED));
	};
	/**
	 * A finger lifted off the pill quotes: a phone may answer that tap with its selection and give no click. The click is
	 * held back, which would come down on what is there then.
	 */
	const lifted = (event: TouchEvent<HTMLButtonElement>) => {
		pressed.current = false;
		const touch = event.changedTouches[0];
		if (touch === undefined || !event.cancelable) return;
		event.preventDefault();
		if (holds(event.currentTarget.getBoundingClientRect(), touch.clientX, touch.clientY)) press(event.currentTarget);
	};
	/** Quotes the files picked in `pane` as a list of their paths, by the button at `box`; then they are no longer picked. */
	const quoteFiles = (pane: Element, box: DOMRect) => {
		const paths = pickedInOrder(pane);
		const behind = isBehind();
		if (paths.length === 0 || !insert(filesMarkdown(pane, paths), behind)) return;
		setPicks(pane, new Set());
		// The bar is gone with the picks: the second of a double tap would press the row under it.
		if (behind) ignoreSecondTap({ box, rises: 0 }, PILL_MS);
		if (behind) tell(box);
		else draft.focus({ at: "caret" });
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
				onClick={(event) => press(event.currentTarget)}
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
	}
	const committer = pickedPane?.querySelector(`[${COMMIT_MARK}]`);
	const bar =
		pickedPane === undefined || committer?.getAttribute(COMMIT_MARK) === "open" ? null : (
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
				onQuote={(box) => quoteFiles(pickedPane, box)}
				pane={pickedPane}
			/>
		);
	return (
		<>
			<span className={styles.mark} data-quote-selection-mark="" hidden ref={mark} />
			{popup === null ? null : createPortal(popup, document.body)}
			{bar}
			{told === undefined || shown.kind === "offer"
				? null
				: createPortal(
						// Said to a screen reader by `announce`.
						<div
							aria-hidden="true"
							className={styles.told}
							data-quote-told=""
							style={{ left: told.x, top: told.y }}
						>
							{t("added")}
						</div>,
						document.body,
					)}
		</>
	);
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

/**
 * The Changes pane of the composer at `mark`'s frame with files picked, if that composer is the one it quotes into; worked
 * by touch the one behind it, too: a phone shows Changes in the chat's place.
 */
function pickedPaneOf(mark: Element | null): Element | undefined {
	const frame = mark?.closest(FRAME);
	if (frame == null) return undefined;
	const pane = Array.from(frame.querySelectorAll(PICKED_IN)).find((one) => picksOf(one).size > 0 && shows(one));
	return pane !== undefined && composerFor(frame, touch() || fingerLast === true) === mark ? pane : undefined;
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

/** Whether `selection` was made from its end toward its start. */
function isBackward(selection: Selection): boolean {
	const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
	if (anchorNode === null || focusNode === null) return false;
	if (anchorNode === focusNode) return focusOffset < anchorOffset;
	return (anchorNode.compareDocumentPosition(focusNode) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
}
