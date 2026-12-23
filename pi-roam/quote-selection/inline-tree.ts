// The Changes pane as one list: the file tree with each file's diff under its own row. The pane (the vcs plugin's) draws
// the tree in its navigator and a card per file below; here the cards are the tree's file rows, folder rows are put
// between them, and the navigator's tree goes. Files start closed, so the pane opens as the tree; a file's row stays at
// the top while its diff scrolls, its folder's row above it.
//
// Nothing of the pane's moves in the page: React keeps its sections where they are. Their list (the parent of
// `[data-vcs-file]`) is a grid (the module's CSS), each section placed in the tree's order by its row. A folder's row
// lies in an element of this plugin's that spans the grid's rows of all it holds, so `position: sticky` ends where the
// folder ends. `InlineTreeHold` (a page hold) does this to every Changes pane that lists all its files' diffs, and
// undoes it where the pane doesn't (more than 100 files, a new folder of many files, one file alone): there the
// navigator's tree is the way to a file. Unmounted, it undoes everything.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import styles from "./inline-tree.module.css";
import { messages } from "./messages.ts";
import { AT, AWAY, CHANGES, LIST } from "./places.ts";

const PANE = "[data-vcs-pane]";
/** Set on a pane drawn as one list: `all`, or `commits` where its navigator still lists the branch's commits. */
const PANE_MARK = "data-quote-files-pane";
/** A folder's element, its path. */
const FOLDER = "data-quote-files-folder";
/** Set on a section under a folder: its row stands below the folder's. */
const NESTED = "data-quote-files-nested";

/** What a pane keeps while it is there: the folders the reader closed, and the files seen (closed once, at first). */
type Kept = { readonly closed: Set<string>; readonly seen: Set<string> };
const kept = new WeakMap<Element, Kept>();

/** A row of the tree: a folder with the files under it, or a file. */
type Row =
	| {
			readonly kind: "folder";
			readonly path: string;
			readonly name: string;
			readonly depth: number;
			readonly files: number;
	  }
	| { readonly kind: "file"; readonly path: string; readonly depth: number };

type Words = { readonly files: (count: number) => string };

/** The latest sync, for a press on a folder's row. */
let sync: (() => void) | undefined;

/** The page hold that draws every Changes pane as one list (see the file's head). */
export function InlineTreeHold(): null {
	const { t } = useMessages(messages);
	const words = useRef<Words>({ files: () => "" });
	words.current = { files: (count) => t("filesCount", count) };
	useEffect(() => {
		let frame = 0;
		const run = () => {
			frame = 0;
			for (const pane of document.querySelectorAll(`${CHANGES} ${PANE}`)) draw(pane, words.current);
		};
		// Before the next paint: the pane's own look never shows first.
		const schedule = () => {
			if (frame === 0) frame = requestAnimationFrame(run);
		};
		const observer = new MutationObserver(schedule);
		observer.observe(document.body, { childList: true, subtree: true });
		sync = run;
		schedule();
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			sync = undefined;
			for (const pane of document.querySelectorAll(PANE)) undo(pane);
		};
	}, []);
	return null;
}

/** Opens every folder of the pane in `changes`. */
export function openFolders(changes: Element): void {
	for (const pane of changes.querySelectorAll(PANE)) kept.get(pane)?.closed.clear();
	sync?.();
}

/**
 * After a press closed `element` (a file's section, a folder), whose top was scrolled away while its row stood at the
 * list's top: scrolls so its row stays there, not somewhere past it.
 */
export function keepInView(element: Element): void {
	const scroller = element.closest("[data-vcs-diffs]");
	if (scroller === null || element.closest(`[${LIST}]`) === null) return;
	requestAnimationFrame(() => {
		if (element.querySelector("[aria-expanded]")?.getAttribute("aria-expanded") !== "false") return;
		// Where its row sticks: below its folder's, in a narrow pane at the list's top.
		const row = element.firstElementChild;
		const sticks = row === null ? 0 : Number.parseFloat(getComputedStyle(row).top) || 0;
		const line = scroller.getBoundingClientRect().top + sticks;
		const above = line - element.getBoundingClientRect().top;
		if (above > 0) scroller.scrollTop -= above;
	});
}

/** Draws `pane` as one list, or as the vcs plugin does where it doesn't list all its files' diffs. */
function draw(pane: Element, words: Words): void {
	const bar = pane.querySelector("[data-vcs-navigator]");
	const list = pane.querySelector<HTMLElement>("[data-vcs-diffs] > :has(> [data-vcs-file])");
	const sections = new Map<string, HTMLElement>();
	for (const section of list?.querySelectorAll<HTMLElement>(":scope > [data-vcs-file]") ?? [])
		sections.set(section.getAttribute("data-vcs-file") ?? "", section);
	// The bar's summary counts every changed file, a new folder's too: all of them have a section here, or it isn't all.
	const total = bar?.querySelector(":scope > span:not([aria-hidden]) > :first-child")?.textContent?.replace(/\D/g, "");
	if (list === null || bar === null || sections.size === 0 || Number(total) !== sections.size) {
		undo(pane);
		return;
	}
	const { closed, seen } = keptOf(pane);
	const commits = pane.querySelector("[data-vcs-all]") !== null;
	set(pane, PANE_MARK, commits ? "commits" : "all");
	// The bar opens the navigator, which holds nothing now but the commits, if any.
	if (commits) bar.removeAttribute("tabindex");
	else set(bar, "tabindex", "-1");
	set(list, LIST, "");

	const rows = rowsOf([...sections.keys()]);
	const folders = new Map<string, HTMLElement>();
	for (const folder of list.querySelectorAll<HTMLElement>(`:scope > [${FOLDER}]`))
		folders.set(folder.getAttribute(FOLDER) ?? "", folder);
	const tracks: string[] = [];
	// The folders around the row at hand, each with where its element starts.
	const around: { readonly element: HTMLElement; readonly depth: number; readonly start: number }[] = [];
	const leave = (depth: number) => {
		while ((around.at(-1)?.depth ?? -1) >= depth) {
			const { element, start } = around.pop()!;
			place(element, `${start} / ${tracks.length + 1}`);
		}
	};
	let last: HTMLElement | undefined;
	let hidden: number | undefined;
	for (const [at, row] of rows.entries()) {
		if (hidden !== undefined && row.depth <= hidden) hidden = undefined;
		const away = hidden !== undefined;
		if (row.kind === "file") {
			const section = sections.get(row.path)!;
			set(section, AT, String(at));
			section.toggleAttribute(AWAY, away);
			section.toggleAttribute(NESTED, row.depth > 0);
			section.style.setProperty("--quote-files-depth", String(row.depth));
			if (!seen.has(row.path)) {
				// Closed by its own chevron, so the pane knows it is. The only file changed stays open.
				const chevron = section.querySelector<HTMLButtonElement>(":scope > header button[aria-expanded='true']");
				if (chevron?.disabled !== true) {
					seen.add(row.path);
					if (sections.size > 1) chevron?.click();
				}
			}
			if (away) continue;
			leave(row.depth);
			tracks.push("auto");
			place(section, `${tracks.length}`);
			continue;
		}
		if (away) continue;
		leave(row.depth);
		const element = folders.get(row.path) ?? makeFolder(row.path, closed);
		folders.delete(row.path);
		// Before the pane's own, in order: React adds its sections after them, never between.
		if (last === undefined ? list.firstElementChild !== element : last.nextElementSibling !== element) {
			if (last === undefined) list.prepend(element);
			else last.after(element);
		}
		last = element;
		const open = !closed.has(row.path);
		showFolder(element, row, open, words);
		tracks.push("var(--quote-files-row)");
		around.push({ element, depth: row.depth, start: tracks.length });
		if (!open) hidden = row.depth;
	}
	leave(0);
	for (const gone of folders.values()) gone.remove();
	const template = tracks.join(" ");
	if (list.style.gridTemplateRows !== template) list.style.gridTemplateRows = template;
	// What else the pane lists (the comments on files not in the range) comes last.
	for (const other of list.querySelectorAll<HTMLElement>(`:scope > :not([data-vcs-file], [${FOLDER}])`))
		place(other, `${tracks.length + 1}`);
}

/** Leaves `pane` as the vcs plugin draws it. */
function undo(pane: Element): void {
	if (!pane.hasAttribute(PANE_MARK)) return;
	pane.removeAttribute(PANE_MARK);
	pane.querySelector("[data-vcs-navigator]")?.removeAttribute("tabindex");
	for (const folder of pane.querySelectorAll(`[${FOLDER}]`)) folder.remove();
	for (const list of pane.querySelectorAll<HTMLElement>(`[${LIST}]`)) {
		list.removeAttribute(LIST);
		list.style.gridTemplateRows = "";
		for (const child of list.querySelectorAll<HTMLElement>(":scope > *")) {
			child.style.gridRow = "";
			delete child.dataset.quoteFilesRow;
			child.style.removeProperty("--quote-files-depth");
			for (const mark of [AT, AWAY, NESTED]) child.removeAttribute(mark);
		}
	}
}

function keptOf(pane: Element): Kept {
	let own = kept.get(pane);
	if (own === undefined) {
		own = { closed: new Set(), seen: new Set() };
		kept.set(pane, own);
	}
	return own;
}

function set(element: Element, name: string, value: string): void {
	if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function place(element: HTMLElement, row: string): void {
	if (element.dataset.quoteFilesRow === row && element.style.gridRow !== "") return;
	element.dataset.quoteFilesRow = row;
	element.style.gridRow = row;
}

/** A folder's element: its row, a button that opens and closes it. */
function makeFolder(path: string, closed: Set<string>): HTMLElement {
	const element = document.createElement("div");
	element.setAttribute(FOLDER, path);
	element.className = styles.folder ?? "";
	const button = document.createElement("button");
	button.type = "button";
	button.className = styles.folderRow ?? "";
	button.title = `${path}/`;
	button.innerHTML = CHEVRON;
	for (const part of [styles.folderName, styles.folderCount]) {
		const span = document.createElement("span");
		span.className = part ?? "";
		button.append(span);
	}
	button.addEventListener("click", () => {
		if (closed.has(path)) closed.delete(path);
		else closed.add(path);
		sync?.();
		keepInView(element);
	});
	element.append(button);
	return element;
}

/** Material Symbols' `chevron_right` (Apache-2.0), turned down while its folder is open. */
const CHEVRON =
	'<svg aria-hidden="true" fill="currentColor" height="16" width="16" viewBox="0 -960 960 960"><path d="M522-480 333-669l51-51 240 240-240 240-51-51 189-189Z"/></svg>';

function showFolder(element: HTMLElement, row: Extract<Row, { kind: "folder" }>, open: boolean, words: Words): void {
	element.style.setProperty("--quote-files-depth", String(row.depth));
	const button = element.firstElementChild!;
	set(button, "aria-expanded", open ? "true" : "false");
	const [, name, count] = button.children;
	write(name, `${row.name}/`);
	write(count, words.files(row.files));
}

/** Writes only a change: the page is watched, and a write each time would never end. */
function write(element: Element | undefined, text: string): void {
	if (element !== undefined && element.textContent !== text) element.textContent = text;
}

/** A folder while the tree is built: what it holds by name (`undefined`: a file). */
type Draft = Map<string, Draft | undefined>;

/**
 * The files `paths` as the pane's tree lists them: folders before files, each in name order, a folder holding one
 * folder only in one row with it.
 */
export function rowsOf(paths: readonly string[]): Row[] {
	const root: Draft = new Map();
	for (const path of paths) {
		const names = path.split("/");
		let folder = root;
		for (const name of names.slice(0, -1)) {
			let next = folder.get(name);
			if (next === undefined) {
				next = new Map();
				folder.set(name, next);
			}
			folder = next;
		}
		folder.set(names.at(-1)!, undefined);
	}
	const rows: Row[] = [];
	const list = (folder: Draft, within: string, depth: number): void => {
		const entries = [...folder].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		for (const [first, child] of entries) {
			if (child === undefined) continue;
			let at = child;
			let name = first;
			for (;;) {
				const [only, ...more] = at;
				if (only?.[1] === undefined || more.length > 0) break;
				name = `${name}/${only[0]}`;
				at = only[1];
			}
			rows.push({ kind: "folder", path: `${within}${name}`, name, depth, files: countOf(at) });
			list(at, `${within}${name}/`, depth + 1);
		}
		for (const [name, child] of entries)
			if (child === undefined) rows.push({ kind: "file", path: `${within}${name}`, depth });
	};
	list(root, "", 0);
	return rows;
}

function countOf(folder: Draft): number {
	let count = 0;
	for (const child of folder.values()) count += child === undefined ? 1 : countOf(child);
	return count;
}
