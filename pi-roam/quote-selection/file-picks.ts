// Picking files in the Changes pane (the vcs plugin's review), to quote them: a check before each file of the tree (in
// the room a folder's chevron takes) and at the start of each file's header, where Viewed was (it goes). A press on a
// check flips it; held and dragged over other files' rows (or sections) it sets each as it set the first, scrolling
// the list at its edges; with Shift it sets every file from the check pressed last. A press on a header anywhere but
// its path, its check and its buttons opens or closes the file's diff, as the header's chevron does.
//
// The pane is the vcs plugin's, drawn by React: `FilePicksHold` (a page hold) watches the page and puts the checks
// into its markup, found by the pane's own marks (`data-vcs-tree-file`, `data-vcs-file`). They are this plugin's
// elements, which React leaves where they are. What is picked is kept per pane for the page's life; the composer's
// part quotes it (`web.tsx`).

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import styles from "./file-picks.module.css";
import { keepInView } from "./inline-tree.ts";
import { messages } from "./messages.ts";
import { AT, AWAY, CHANGES, COMMITTED, LIST, PICKED_IN, SIDE_SHOWN } from "./places.ts";
import { codeSpan } from "./quote-markdown.ts";

const TREE_FILE = "[data-vcs-tree-file]";
const SECTION = "[data-vcs-file]";
const HEADER = `${SECTION} > header`;
const CHECK = "[data-quote-files-check]";
/** Set on a header holding a check: Viewed goes, and a press on it opens and closes it (the module's CSS). */
const HEAD_MARK = "data-quote-files-head";
/** Set on a tree row or a file's section that is picked. */
const PICKED = "data-quote-files-picked";
/** What in a header does its own thing on a press: no toggle from there. */
const OWN_PRESS = "button, a, input, label, select, textarea, [role='checkbox'], [data-vcs-open-file]";
/** The files' bar (`files-bar.tsx`). */
const BAR = "[role='toolbar'][data-quote-selection]";
/** How near a scrolling list's edge a drag scrolls it, and how far a frame scrolls it at most, in pixels. */
const EDGE = 40;
const SPEED = 18;

/** A check's kind: on a file of the tree, or on a file's header. */
type Kind = "tree" | "file";

const EMPTY: ReadonlySet<string> = new Set();
const picks = new WeakMap<Element, ReadonlySet<string>>();
const listeners = new Set<() => void>();
let version = 0;

/** Calls `listener` at each change of what is picked; answers how to stop. */
export function subscribePicks(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** A number that changes with what is picked anywhere (`useSyncExternalStore`). */
export function picksVersion(): number {
	return version;
}

/** The paths picked in `pane`. */
export function picksOf(pane: Element): ReadonlySet<string> {
	return picks.get(pane) ?? EMPTY;
}

/** Picks `next` in `pane`, its checks shown so. */
export function setPicks(pane: Element, next: ReadonlySet<string>): void {
	picks.set(pane, next);
	syncChecks(pane);
	told();
}

/** Has what is picked read again: it changed, or the changes plugin's pane shows its other side, with its own picks. */
function told(): void {
	version += 1;
	for (const listener of listeners) listener();
}

/** The paths picked in `pane` in the order it lists them (its tree's, then its diffs'); the rest after, by name. */
export function pickedInOrder(pane: Element): string[] {
	const picked = picksOf(pane);
	// Drawn as one list, the diffs are the tree; the navigator's own is out of sight.
	const kinds: readonly Kind[] = pane.querySelector(`[${LIST}]`) === null ? ["tree", "file"] : ["file", "tree"];
	const listed = [...new Set(kinds.flatMap((kind) => pathsOf(pane, kind)))].filter((path) => picked.has(path));
	const rest = [...picked].filter((path) => !listed.includes(path)).sort();
	return [...listed, ...rest];
}

/** The quote of files `paths` of `pane`: a list of their paths, each with its lines added and removed. */
export function filesMarkdown(pane: Element, paths: readonly string[]): string {
	return paths
		.map((path) => {
			const counts = countsOf(pane, path);
			return `- ${codeSpan(path)}${counts === "" ? "" : ` (${counts})`}`;
		})
		.join("\n");
}

/**
 * The page hold that puts the checks into every Changes pane as it draws, and takes the presses and drags on them and
 * on the files' headers. Unmounted (the plugin reloads, or goes off), it takes its checks and marks away.
 */
export function FilePicksHold(): null {
	const { t } = useMessages(messages);
	const words = useRef(t);
	words.current = t;
	useEffect(() => {
		const label = (path: string) => words.current("pickFile", path);
		let frame = 0;
		const decorateAll = () => {
			frame = 0;
			for (const pane of document.querySelectorAll(PICKED_IN)) decorate(pane, label);
		};
		const schedule = () => {
			if (frame === 0) frame = requestAnimationFrame(decorateAll);
		};
		const observer = new MutationObserver(schedule);
		observer.observe(document.body, { childList: true, subtree: true });
		schedule();
		document.addEventListener("pointerdown", pressed, true);
		document.addEventListener("pointermove", moved, true);
		document.addEventListener("pointerup", ended, true);
		document.addEventListener("pointercancel", ended, true);
		document.addEventListener("click", clicked, true);
		document.addEventListener("keydown", keyed, true);
		document.addEventListener("selectstart", selecting, true);
		document.addEventListener(COMMITTED, committed);
		document.addEventListener(SIDE_SHOWN, told);
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			ended();
			document.removeEventListener("pointerdown", pressed, true);
			document.removeEventListener("pointermove", moved, true);
			document.removeEventListener("pointerup", ended, true);
			document.removeEventListener("pointercancel", ended, true);
			document.removeEventListener("click", clicked, true);
			document.removeEventListener("keydown", keyed, true);
			document.removeEventListener("selectstart", selecting, true);
			document.removeEventListener(COMMITTED, committed);
			document.removeEventListener(SIDE_SHOWN, told);
			for (const check of document.querySelectorAll(CHECK)) check.remove();
			for (const marked of document.querySelectorAll(`[${HEAD_MARK}], [${PICKED}]`)) {
				marked.removeAttribute(HEAD_MARK);
				marked.removeAttribute(PICKED);
			}
		};
	}, []);
	return null;
}

/** Puts a check on each file of `pane` that has none yet: in its tree row, and at the start of its header. */
function decorate(pane: Element, label: (path: string) => string): void {
	let added = false;
	for (const row of pane.querySelectorAll(`${TREE_FILE}:not(:has(${CHECK}))`)) {
		const path = row.getAttribute("data-vcs-tree-file") ?? "";
		const check = makeCheck("tree", path, label(path));
		// The room a folder's chevron takes, empty on a file's row: the check stands under its folder's chevron.
		const room = row.firstElementChild;
		if (room !== null && room.childNodes.length === 0) room.append(check);
		else row.prepend(check);
		added = true;
	}
	for (const header of pane.querySelectorAll(`${HEADER}:not(:has(> ${CHECK}))`)) {
		const path = header.parentElement?.getAttribute("data-vcs-file") ?? "";
		header.prepend(makeCheck("file", path, label(path)));
		header.setAttribute(HEAD_MARK, "");
		added = true;
	}
	if (added) syncChecks(pane);
}

/** A check for file `path`: in a header one the keyboard reaches; in the tree the row's button is the keyboard's. */
function makeCheck(kind: Kind, path: string, label: string): HTMLElement {
	const check = document.createElement("span");
	check.className = styles.check ?? "";
	check.setAttribute("data-quote-files-check", kind);
	check.setAttribute("data-path", path);
	check.setAttribute("role", "checkbox");
	check.setAttribute("aria-checked", "false");
	check.setAttribute("aria-label", label);
	check.title = label;
	check.tabIndex = kind === "file" ? 0 : -1;
	check.innerHTML = TICK;
	return check;
}

/** A check's tick, seen while it is checked: Material Symbols' `check` (Apache-2.0), the one of Elanor's Checkbox. */
const TICK =
	'<svg aria-hidden="true" fill="currentColor" focusable="false" viewBox="0 -960 960 960"><path d="M389-267 195-460l51-52 143 143 325-324 51 51-376 375Z"/></svg>';

/** Shows what is picked in `pane` on its checks and their rows. */
function syncChecks(pane: Element): void {
	const picked = picksOf(pane);
	for (const check of pane.querySelectorAll(CHECK)) {
		const kind = kindOf(check);
		const holder = check.closest(kind === "tree" ? TREE_FILE : SECTION);
		// A row drawn anew for another file keeps no check of the one before.
		const path = holder?.getAttribute(kind === "tree" ? "data-vcs-tree-file" : "data-vcs-file") ?? "";
		if (check.getAttribute("data-path") !== path) check.setAttribute("data-path", path);
		const on = picked.has(path);
		check.setAttribute("aria-checked", on ? "true" : "false");
		holder?.toggleAttribute(PICKED, on);
	}
}

function kindOf(check: Element): Kind {
	return check.getAttribute("data-quote-files-check") === "tree" ? "tree" : "file";
}

/** The paths of `pane`'s files with a check of `kind`, in the order it shows them. */
function pathsOf(pane: Element, kind: Kind): string[] {
	const attribute = kind === "tree" ? "data-vcs-tree-file" : "data-vcs-file";
	const place = (holder: Element) => Number(holder.getAttribute(AT) ?? 0);
	return Array.from(pane.querySelectorAll(`[${attribute}]`))
		.sort((a, b) => place(a) - place(b))
		.map((holder) => holder.getAttribute(attribute) ?? "");
}

/** The paths of `pane`'s files a span of checks reaches: not those in a closed folder. */
function reachable(pane: Element, kind: Kind): string[] {
	const away = new Set(
		Array.from(pane.querySelectorAll(`[${AWAY}]`), (section) => section.getAttribute("data-vcs-file") ?? ""),
	);
	return pathsOf(pane, kind).filter((path) => kind === "tree" || !away.has(path));
}

/** A file's lines added and removed as the pane shows them: its header's (exact), else its tree row's. */
function countsOf(pane: Element, path: string): string {
	const section = Array.from(pane.querySelectorAll(SECTION)).find((one) => one.getAttribute("data-vcs-file") === path);
	const row = Array.from(pane.querySelectorAll(TREE_FILE)).find(
		(one) => one.getAttribute("data-vcs-tree-file") === path,
	);
	const counts =
		section?.querySelector(":scope > header [data-vcs-open-file]")?.nextElementSibling ?? row?.lastElementChild;
	if (counts == null) return "";
	return Array.from(counts.children, (count) => (count.textContent ?? "").trim())
		.filter((count) => /^[+−-]/.test(count))
		.join(" ");
}

/** A drag over checks: the pane, the kind, the files in order, what was picked before, and the span it sets. */
type Drag = {
	readonly pane: Element;
	readonly kind: Kind;
	readonly order: readonly string[];
	readonly before: ReadonlySet<string>;
	readonly from: number;
	readonly on: boolean;
	readonly scroller: Element | null;
	at: number;
	x: number;
	y: number;
	frame: number;
};

let drag: Drag | undefined;
/** Whether the last press was on a check: its click is that press's still, whatever the pick brought under the finger. */
let picking = false;
/** Where the last press on a check was. */
let spot = { x: Number.NEGATIVE_INFINITY, y: 0 };

/** How far (px) `x`, `y` is from the last press on a check. */
export function fromCheck(x: number, y: number): number {
	return Math.hypot(x - spot.x, y - spot.y);
}

/** The check pressed last, where Shift sets a span from. */
let anchor: { readonly pane: Element; readonly kind: Kind; readonly path: string } | undefined;

/** A press on a check: flips it (Shift: sets the span from the last one), and starts a drag over the others. */
function pressed(event: PointerEvent): void {
	const check = event.target instanceof Element ? event.target.closest(CHECK) : null;
	const pane = check?.closest(PICKED_IN);
	picking = false;
	if (check == null || pane == null || event.button !== 0) return;
	picking = true;
	spot = { x: event.clientX, y: event.clientY };
	// No text selection, no focus, and not the row's own press (the tree's pick).
	event.preventDefault();
	event.stopPropagation();
	const kind = kindOf(check);
	const path = check.getAttribute("data-path") ?? "";
	const order = reachable(pane, kind);
	const at = order.indexOf(path);
	if (at === -1) return;
	const before = picksOf(pane);
	const from = event.shiftKey && anchor?.pane === pane && anchor.kind === kind ? order.indexOf(anchor.path) : -1;
	ended();
	drag = {
		pane,
		kind,
		order,
		before,
		from: from === -1 ? at : from,
		on: !before.has(path),
		scroller: scrollerOf(check),
		at,
		x: event.clientX,
		y: event.clientY,
		frame: 0,
	};
	spread(drag, at);
	anchor = { pane, kind, path };
	drag.frame = requestAnimationFrame(edgeScroll);
}

function moved(event: PointerEvent): void {
	if (drag === undefined) return;
	drag.x = event.clientX;
	drag.y = event.clientY;
	follow(drag);
}

function ended(): void {
	if (drag !== undefined) cancelAnimationFrame(drag.frame);
	drag = undefined;
}

/** Sets the files from where the drag started to `to` as the first was set; the rest as they were before. */
function spread(state: Drag, to: number): void {
	state.at = to;
	const next = new Set(state.before);
	const low = Math.min(state.from, to);
	const high = Math.max(state.from, to);
	for (let index = low; index <= high; index++) {
		const path = state.order[index]!;
		if (state.on) next.add(path);
		else next.delete(path);
	}
	setPicks(state.pane, next);
}

/** The file under the pointer, its row or its section (its diff too), reached by the drag. */
function follow(state: Drag): void {
	let under = document.elementFromPoint(state.x, state.y);
	// Held over the files' bar, below the list, the drag reaches the last row in sight.
	const foot = state.scroller?.getBoundingClientRect().bottom;
	if (under?.closest(BAR) != null && foot !== undefined) under = document.elementFromPoint(state.x, foot - 2);
	if (under === null || !state.pane.contains(under)) return;
	const attribute = state.kind === "tree" ? "data-vcs-tree-file" : "data-vcs-file";
	const path = under.closest(`[${attribute}]`)?.getAttribute(attribute);
	const index = path == null ? -1 : state.order.indexOf(path);
	if (index !== -1 && index !== state.at) spread(state, index);
}

/** While a drag holds near its list's top or bottom edge, scrolls the list, the faster the nearer. */
function edgeScroll(): void {
	const state = drag;
	if (state === undefined) return;
	const box = state.scroller?.getBoundingClientRect();
	if (state.scroller != null && box !== undefined) {
		const above = box.top + EDGE - state.y;
		const below = state.y - (box.bottom - EDGE);
		const step = above > 0 ? -Math.min(above, EDGE) : below > 0 ? Math.min(below, EDGE) : 0;
		if (step !== 0) {
			state.scroller.scrollTop += Math.round((step / EDGE) * SPEED);
			follow(state);
		}
	}
	state.frame = requestAnimationFrame(edgeScroll);
}

/** The nearest box around `element` that scrolls up and down. */
function scrollerOf(element: Element): Element | null {
	for (let at = element.parentElement; at !== null; at = at.parentElement) {
		const { overflowY } = getComputedStyle(at);
		if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight) return at;
	}
	return null;
}

/**
 * A click on a check is its press's (taken already): the tree row's pick doesn't follow. One on a file's header,
 * elsewhere than its path, its check and its buttons, opens or closes the file's diff by its chevron, unless it ended
 * a selection of the header's words.
 */
function clicked(event: MouseEvent): void {
	const target = event.target instanceof Element ? event.target : null;
	if (picking && event.detail > 0) {
		// The files' bar comes at the first pick, and may come right there.
		picking = false;
		event.preventDefault();
		event.stopPropagation();
		return;
	}
	if (target === null || target.closest(CHANGES) === null) return;
	if (target.closest(CHECK) !== null) {
		event.preventDefault();
		event.stopPropagation();
		return;
	}
	const header = target.closest(HEADER);
	if (header === null || !header.hasAttribute(HEAD_MARK)) return;
	const own = target.closest(OWN_PRESS);
	if (own !== null && header.contains(own)) {
		// One pressed by code (Collapse all) scrolls nothing.
		if (event.isTrusted && own.matches("[aria-expanded]")) keepInView(header.parentElement!);
		return;
	}
	const selection = document.getSelection();
	if (selection !== null && !selection.isCollapsed && selection.rangeCount > 0) {
		if (selection.getRangeAt(0).intersectsNode(header)) return;
	}
	header.querySelector<HTMLButtonElement>("button[aria-expanded]")?.click();
	keepInView(header.parentElement!);
}

/** Space (or Enter) on a header's check flips it. */
function keyed(event: KeyboardEvent): void {
	const check = event.target instanceof Element ? event.target.closest(CHECK) : null;
	const pane = check?.closest(PICKED_IN);
	if (check == null || pane == null || (event.key !== " " && event.key !== "Enter")) return;
	event.preventDefault();
	event.stopPropagation();
	const path = check.getAttribute("data-path") ?? "";
	const next = new Set(picksOf(pane));
	if (next.has(path)) next.delete(path);
	else next.add(path);
	setPicks(pane, next);
	anchor = { pane, kind: kindOf(check), path };
}

/** The files a pane committed are no longer picked. */
function committed(event: Event): void {
	const pane = event.target instanceof Element ? event.target.closest(PICKED_IN) : null;
	if (pane === null) return;
	const next = new Set(picksOf(pane));
	for (const path of (event as CustomEvent<{ readonly paths: readonly string[] }>).detail.paths) next.delete(path);
	setPicks(pane, next);
}

/** No text is selected while a drag sets checks. */
function selecting(event: Event): void {
	if (drag !== undefined) event.preventDefault();
}
