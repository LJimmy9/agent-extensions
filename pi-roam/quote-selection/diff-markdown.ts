// A selection in the Changes pane (the vcs plugin's review: its diffs, comments, file headers and navigator) as a
// quote. The diff's lines it covers are code under their file's path and lines (`src/move.ts:40-52`): a fenced block,
// tagged `diff` with each line's sign where lines changed, else in the file's language; a part of one line is a code
// span. Several lines are quoted whole, as the lines their numbers name. Split, a selection made down one side quotes
// that side only. What else it covers (a comment, a note) is the transcript's Markdown (`selectionMarkdown`); a file's
// header beside its lines is left out (they name it), alone its path is quoted.
//
// It reads the pane's own marks: `data-vcs-file` (a file's section, its path), `data-vcs-diff` (a diff, `unified` or
// `split`), `data-change` (a row of it, or a half of a split pair: `same`, `add`, `remove`, `empty`), `data-vcs-line`
// (a line's number, `old:38`), `data-vcs-hunk` (a hunk's head).

import { codeSpan, fenced, isQuoted, selectionMarkdown, wholeChips } from "./quote-markdown.ts";

/** A quote: its Markdown, its words on one line (for the card), and the ranges it quotes (kept marked meanwhile). */
export type Quote = { readonly markdown: string; readonly excerpt: string; readonly marks: readonly Range[] };

/** The words a quote of the Changes pane writes: the mark after lines of the file before the change. */
export type DiffWords = { readonly before: string };

const DIFF = "[data-vcs-diff]";
const FILE = "[data-vcs-file]";
const HUNK = "[data-vcs-hunk]";
const HEADER = "[data-vcs-file] > header";

type Side = "old" | "new";
type Change = "same" | "add" | "remove";

/** A line of a diff the selection covers. */
type Line = {
	readonly kind: "line";
	readonly row: Element;
	readonly code: Element;
	readonly change: Change;
	readonly old: number | undefined;
	readonly new: number | undefined;
	/** The side of a split pair it is a half of; none in a unified diff. */
	readonly side: Side | undefined;
	/** All its text, and the part of it selected. */
	readonly text: string;
	readonly part: Range;
};

/** A hunk's head the selection covers. */
type Hunk = { readonly kind: "hunk"; readonly row: Element; readonly text: string };

/** What a selection covers, in the page's order: lines, a hunk's head, other words, a file's header. */
type Unit =
	| Line
	| Hunk
	| { readonly kind: "text"; readonly node: Text; readonly start: number; readonly end: number }
	| { readonly kind: "header" };

/** The parts of a quote: a run of one file's lines, or other words. */
type Piece =
	| { readonly kind: "lines"; readonly file: string; readonly diff: Element; lines: (Line | Hunk)[] }
	| { readonly kind: "text"; readonly range: Range };

/** The quote of `range`, a selection in the Changes pane. */
export function changesQuote(range: Range, words: DiffWords): Quote {
	const units = unitsOf(range);
	// Neither lines nor a hunk's head: words of the pane, its paths among them.
	if (!units.some((unit) => unit.kind === "line" || unit.kind === "hunk")) return wordsQuote(range);
	const pieces = piecesOf(units);
	const markdown: string[] = [];
	const excerpt: string[] = [];
	const marks: Range[] = [];
	for (const piece of pieces) {
		if (piece.kind === "text") {
			const text = selectionMarkdown(piece.range);
			if (text === "") continue;
			markdown.push(text);
			excerpt.push(text);
			marks.push(piece.range);
			continue;
		}
		const lines = sideOf(piece.lines, range);
		if (lines.length === 0) continue;
		const label = labelOf(piece.file, lines, words);
		const only = lines.length === 1 ? lines[0] : undefined;
		// A part of one line: that part, as a code span.
		if (only?.kind === "line" && !whole(only)) {
			const part = only.part.toString();
			markdown.push(`${codeSpan(label)}: ${codeSpan(part)}`);
			excerpt.push(`${label} ${part}`);
			marks.push(only.part);
			continue;
		}
		const changed = lines.some((line) => line.kind === "hunk" || line.change !== "same");
		const code = lines.map((line) =>
			line.kind === "hunk" ? line.text : `${changed ? SIGNS[line.change] : ""}${line.text}`,
		);
		markdown.push(`${codeSpan(label)}\n${fenced(code.join("\n"), changed ? "diff" : languageOf(piece.file))}`);
		excerpt.push(`${label} ${lines.map((line) => line.text).join(" ")}`);
		for (const line of lines) marks.push(contentsOf(line.kind === "line" ? line.code : line.row));
	}
	return { markdown: markdown.join("\n\n"), excerpt: oneLine(excerpt.join(" ")), marks };
}

/** A quote of words alone, as in a transcript. */
export function wordsQuote(range: Range): Quote {
	return { markdown: selectionMarkdown(range), excerpt: wordsOf(range), marks: [range] };
}

/** The words of `range` on one line, a space between what stands apart on the page: items, cells, paragraphs. */
function wordsOf(selected: Range): string {
	const range = wholeChips(selected);
	const around = elementOf(range.commonAncestorContainer);
	if (around === null) return oneLine(range.toString());
	const walker = document.createTreeWalker(around, NodeFilter.SHOW_TEXT);
	const words: string[] = [];
	let block: Element | null = null;
	while (walker.nextNode()) {
		const text = walker.currentNode as Text;
		if (!range.intersectsNode(text) || !isQuoted(text)) continue;
		const from = text === range.startContainer ? range.startOffset : 0;
		const to = text === range.endContainer ? range.endOffset : text.data.length;
		const now = text.parentElement?.closest(APART) ?? null;
		if (now !== block) words.push(" ");
		block = now;
		words.push(text.data.slice(from, to));
	}
	return oneLine(words.join(""));
}

/** What stands on a line or in a place of its own. */
const APART = "p, li, td, th, h1, h2, h3, h4, h5, h6, pre, div, blockquote, summary, dt, dd";

/** The signs of the changes, as a diff writes them. */
const SIGNS: Record<Change, string> = { same: " ", add: "+", remove: "-" };

/** What `range` covers, in the page's order: each text it holds a part of, a line once, a hunk's head once. */
function unitsOf(range: Range): Unit[] {
	const around = elementOf(range.commonAncestorContainer);
	if (around === null) return [];
	const units: Unit[] = [];
	const seen = new Set<Element>();
	const walker = document.createTreeWalker(around, NodeFilter.SHOW_TEXT, {
		acceptNode: (node) => (range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
	});
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const text = node as Text;
		const start = text === range.startContainer ? range.startOffset : 0;
		const end = text === range.endContainer ? range.endOffset : text.length;
		if (end <= start) continue;
		const parent = text.parentElement;
		if (parent === null) continue;
		const hunk = parent.closest(HUNK);
		if (hunk !== null && hunk.closest(DIFF) !== null) {
			if (!seen.has(hunk)) units.push({ kind: "hunk", row: hunk, text: hunkText(hunk) });
			seen.add(hunk);
			continue;
		}
		const row = rowOf(parent);
		if (row !== null) {
			// A row's numbers find it, so a blank line inside the selection counts too; it counts where its code does.
			if (!seen.has(row)) {
				const line = lineOf(row, range);
				if (line !== undefined) units.push(line);
			}
			seen.add(row);
			continue;
		}
		if (parent.closest(HEADER) !== null) units.push({ kind: "header" });
		else units.push({ kind: "text", node: text, start, end });
	}
	return units;
}

/** `units` as pieces: a file's lines in a run, words between them as one range each; a header parts them only. */
function piecesOf(units: readonly Unit[]): Piece[] {
	const pieces: Piece[] = [];
	let current: Piece | undefined;
	for (const unit of units) {
		if (unit.kind === "header") current = undefined;
		else if (unit.kind === "text") {
			if (current?.kind === "text") current.range.setEnd(unit.node, unit.end);
			else {
				const words = document.createRange();
				words.setStart(unit.node, unit.start);
				words.setEnd(unit.node, unit.end);
				current = { kind: "text", range: words };
				pieces.push(current);
			}
		} else {
			const diff = unit.row.closest(DIFF)!;
			const file = unit.row.closest(FILE)?.getAttribute("data-vcs-file") ?? "";
			if (current?.kind === "lines" && current.diff === diff) current.lines.push(unit);
			else {
				current = { kind: "lines", file, diff, lines: [unit] };
				pieces.push(current);
			}
		}
	}
	return pieces;
}

/**
 * The lines of a run as a unified diff shows them. Split, the side the selection was made down (both its ends in
 * halves of one side, or its one end in a half): that side's halves only; across both sides, each kept line once and
 * each run of changes with its removed lines before its added ones.
 */
function sideOf(lines: readonly (Line | Hunk)[], range: Range): (Line | Hunk)[] {
	if (!lines.some((line) => line.kind === "line" && line.side !== undefined)) return [...lines];
	const from = halfSide(range.startContainer);
	const to = halfSide(range.endContainer);
	const one = from === undefined ? to : to === undefined || to === from ? from : undefined;
	if (one !== undefined) return lines.filter((line) => line.kind === "hunk" || line.side === one);
	// A kept line shows in both halves: its new one stays, where both are selected.
	const halves = new Set(lines.map((line) => line.row));
	const kept = lines.filter((line) => {
		if (line.kind === "hunk" || line.change !== "same" || line.side !== "old") return true;
		const twin = line.row.parentElement?.lastElementChild;
		return twin == null || twin === line.row || !halves.has(twin);
	});
	const ordered: (Line | Hunk)[] = [];
	let run: Line[] = [];
	const flush = () => {
		ordered.push(...run.filter((line) => line.change === "remove"), ...run.filter((line) => line.change === "add"));
		run = [];
	};
	for (const line of kept) {
		if (line.kind === "line" && line.change !== "same") run.push(line);
		else {
			flush();
			ordered.push(line);
		}
	}
	flush();
	return ordered;
}

/** `path:from-to` of the lines' numbers in the file as it is now; of their numbers before the change, if none is. */
function labelOf(path: string, lines: readonly (Line | Hunk)[], words: DiffWords): string {
	const numbers = (side: Side) =>
		lines.flatMap((line) => {
			const number = line.kind === "line" ? line[side] : undefined;
			return number === undefined ? [] : [number];
		});
	const now = numbers("new");
	if (now.length > 0) return `${path}:${span(now)}`;
	const before = numbers("old");
	if (before.length > 0) return `${path}:${span(before)} ${words.before}`;
	return path;
}

function span(numbers: readonly number[]): string {
	const from = Math.min(...numbers);
	const to = Math.max(...numbers);
	return from === to ? `${from}` : `${from}-${to}`;
}

/** The diff's row (or split half) holding `element`, with a change; none outside a diff's rows. */
function rowOf(element: Element): Element | null {
	const row = element.closest("[data-change]");
	if (row === null || row.closest(DIFF) === null) return null;
	return row.getAttribute("data-change") === "empty" ? null : row;
}

/** The line `row` holds, if `range` selects any of its code, or holds the whole of it (a blank line). */
function lineOf(row: Element, range: Range): Line | undefined {
	const code = row.querySelector(":scope > span:not([aria-hidden])");
	const change = row.getAttribute("data-change");
	if (code === null || (change !== "same" && change !== "add" && change !== "remove")) return undefined;
	const text = code.textContent ?? "";
	const part = clipTo(contentsOf(code), range);
	if (part.toString() === "" && !(text === "" && range.comparePoint(code, 0) === 0)) return undefined;
	const numbers = new Map<string, number>();
	for (const button of row.querySelectorAll("[data-vcs-line]")) {
		const [side, number] = (button.getAttribute("data-vcs-line") ?? "").split(":");
		if (side !== undefined && number !== undefined) numbers.set(side, Number(number));
	}
	const split = row.closest(DIFF)?.getAttribute("data-vcs-diff") === "split";
	const side = split ? sideOfHalf(row) : undefined;
	return { kind: "line", row, code, change, old: numbers.get("old"), new: numbers.get("new"), side, text, part };
}

/** Whether a line is selected whole, or all of it but blanks at its ends. */
function whole(line: Line): boolean {
	const part = line.part.toString();
	return part === line.text || part.trim() === line.text.trim();
}

/** The side of the split half holding `node`, if one does. */
function halfSide(node: Node): Side | undefined {
	const element = elementOf(node);
	const row = element === null ? null : rowOf(element);
	if (row === null || row.closest(DIFF)?.getAttribute("data-vcs-diff") !== "split") return undefined;
	return sideOfHalf(row);
}

/** A split pair's first half is the old side, its second the new. */
function sideOfHalf(half: Element): Side {
	return half.parentElement?.firstElementChild === half ? "old" : "new";
}

/** A hunk's head as a diff writes it: `@@ -40 +40 @@ section`. */
function hunkText(hunk: Element): string {
	return Array.from(hunk.children)
		.map((part) => (part.textContent ?? "").trim())
		.filter((part) => part !== "")
		.join(" ");
}

/** A file's language for a fence, by its name: its extension; none where it has none. */
function languageOf(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
	if (name === "dockerfile" || name === "makefile") return name;
	const dot = name.lastIndexOf(".");
	const extension = dot <= 0 ? "" : name.slice(dot + 1);
	return /^[a-z0-9+-]{1,12}$/.test(extension) ? extension : "";
}

/** A range over all `element` holds. */
function contentsOf(element: Node): Range {
	const range = document.createRange();
	range.selectNodeContents(element);
	return range;
}

/** `part` cut to lie inside `range` (collapsed where they don't meet). */
function clipTo(part: Range, range: Range): Range {
	if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0)
		part.setStart(range.startContainer, range.startOffset);
	if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
	return part;
}

function elementOf(node: Node): Element | null {
	return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}
