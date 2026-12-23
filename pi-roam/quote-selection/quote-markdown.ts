// A selection in a transcript as Markdown, for a quote: the rendered answer's code, lists, emphasis, links, headings,
// quotes and tables written back as Markdown, a sent chip as the words it draws, and the transcript's controls (Copy,
// Quote, a time, what is hidden from the reader) left out. A selection inside one code block is that code, fenced; one
// inside a code span, that span.

/** What a quote leaves out of a selection: controls and what the reader doesn't read. A chip is taken first. */
const LEFT_OUT = "button, svg, style, script, time, [aria-hidden='true'], [inert], [hidden], [data-quote-selection]";

/** A sent chip (a file, a person, a thing), as the transcript plugin marks it, and a file chip's name in it. */
const CHIP = "[data-mention-copy]";
const CHIP_NAME = "[data-file-chip='name']";

/** A file's path in the Changes pane's file header (the vcs plugin's `FileSection`): a button that opens the file. */
const PATH = "[data-vcs-open-file]";

/** Where a list item stands: its list's kind. */
type Context = { readonly list: "ul" | "ol" | undefined };

/** The Markdown of `range`: empty where it holds no words. */
export function selectionMarkdown(selected: Range): string {
	const range = wholeChips(selected);
	const around = elementOf(range.commonAncestorContainer);
	if (around?.closest("pre") != null) return fenced(range.toString());
	if (around?.closest("code") != null) return codeSpan(range.toString());
	if (around?.closest(PATH) != null) return codeSpan(oneLine(range.toString()));
	const table = around?.closest("table");
	if (table != null && around?.closest("td, th, caption") == null) return tableOf(rowsIn(table, range));
	// A selection across a list's items clones the items without their list.
	const list = around?.closest("ul, ol");
	const context: Context = { list: list == null ? undefined : list.tagName === "OL" ? "ol" : "ul" };
	const markdown = tidy(childrenOf(range.cloneContents(), context));
	return markdown !== "" ? markdown : range.toString().trim();
}

/**
 * The words a sent chip shows: a file's name alone, once. Its chip holds more: "Upload" before the name of a file sent
 * from here, its path to be read aloud, and what the browser's own copy takes, both unseen.
 */
function chipWords(chip: Element): string {
	return oneLine((chip.querySelector(CHIP_NAME) ?? chip).textContent ?? "");
}

/** `range` with a chip it begins or ends in taken whole. */
function wholeChips(range: Range): Range {
	const start = elementOf(range.startContainer)?.closest(CHIP);
	const end = elementOf(range.endContainer)?.closest(CHIP);
	if (start == null && end == null) return range;
	const whole = range.cloneRange();
	if (start != null) whole.setStartBefore(start);
	if (end != null) whole.setEndAfter(end);
	return whole;
}

/** `markdown` as a Markdown blockquote, each line marked. */
export function blockquote(markdown: string): string {
	return markdown
		.trim()
		.split("\n")
		.map((line) => (line === "" ? ">" : `> ${line}`))
		.join("\n");
}

/** What parts a new paragraph from `value`, a draft it goes to the end of: a blank line, less the breaks already there. */
export function gapAfter(value: readonly unknown[]): string {
	const last = value.findLastIndex((part) => typeof part !== "string" || part.trim() !== "");
	if (last === -1) return "";
	const tail = value.slice(typeof value[last] === "string" ? last : last + 1).join("");
	const breaks = /\s*$/.exec(tail)?.[0].split("\n").length ?? 1;
	return "\n".repeat(Math.max(0, 3 - breaks));
}

function elementOf(node: Node): Element | null {
	return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function childrenOf(node: Node, context: Context): string {
	let text = "";
	let item = 0;
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName === "LI") item += 1;
		text += markdownOf(child, context, item);
	}
	return text;
}

function markdownOf(node: Node, context: Context, item: number): string {
	if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
	if (node.nodeType !== Node.ELEMENT_NODE) return "";
	const element = node as Element;
	if (element.matches(CHIP)) return chipWords(element);
	// A file's path in the Changes pane's header: a button, yet the words a reader quotes.
	if (element.matches(PATH)) return codeSpan(oneLine(element.textContent ?? ""));
	if (element.matches(LEFT_OUT)) return "";
	const inner = () => childrenOf(element, context);
	const tag = element.tagName.toLowerCase();
	switch (tag) {
		case "br":
			return "\n";
		case "hr":
			return "\n\n---\n\n";
		case "pre":
			return `\n\n${fenced(element.textContent ?? "")}\n\n`;
		case "code":
			return codeSpan(element.textContent ?? "");
		case "strong":
		case "b":
			return wrapped(inner(), "**");
		case "em":
		case "i":
			return wrapped(inner(), "*");
		case "s":
		case "del":
			return wrapped(inner(), "~~");
		case "a": {
			const words = inner();
			const href = element.getAttribute("href") ?? "";
			return /^(https?:|mailto:)/.test(href) && words.trim() !== href ? `[${words.trim()}](${href})` : words;
		}
		case "img": {
			const alt = element.getAttribute("alt") ?? "";
			return alt === "" ? "" : `[${alt}]`;
		}
		case "h1":
		case "h2":
		case "h3":
		case "h4":
		case "h5":
		case "h6":
			return `\n\n${"#".repeat(Number(tag[1]))} ${oneLine(inner())}\n\n`;
		case "ul":
		case "ol":
			return `\n\n${childrenOf(element, { list: tag })}\n\n`;
		case "li":
			return listItem(element, context, item);
		case "blockquote":
			return `\n\n${blockquote(tidy(inner()))}\n\n`;
		case "table":
			return `\n\n${table(element, context)}\n\n`;
		case "details":
			// A closed one shows its summary only.
			return element.hasAttribute("open")
				? `\n\n${inner()}\n\n`
				: `\n\n${childrenOf(summaryOf(element), context)}\n\n`;
		default:
			return BLOCKS.has(tag) ? `\n\n${inner()}\n\n` : inner();
	}
}

/** The elements that stand apart from what is around them. */
const BLOCKS = new Set([
	"p",
	"div",
	"section",
	"article",
	"aside",
	"header",
	"footer",
	"figure",
	"figcaption",
	"summary",
	"dl",
	"dt",
	"dd",
	"nav",
	"main",
]);

function summaryOf(details: Element): Node {
	return details.querySelector(":scope > summary") ?? document.createDocumentFragment();
}

/**
 * A list item: its marker, then its lines hung under its first, without blank lines (a tight list); a nested list's
 * items hang under it by the same rule.
 */
function listItem(element: Element, context: Context, item: number): string {
	const marker = context.list === "ol" ? `${item}. ` : "- ";
	const lines = tidy(childrenOf(element, context))
		.split("\n")
		.filter((line) => line.trim() !== "");
	const [first = "", ...rest] = lines;
	const hang = " ".repeat(marker.length);
	return `\n${marker}${first}${rest.map((line) => `\n${hang}${line}`).join("")}`;
}

function table(element: Element, context: Context): string {
	const rows = Array.from(element.querySelectorAll("tr")).map(
		(row): Row => ({
			cells: Array.from(row.children).map((cell) => cellOf(cell, context)),
			head: row.querySelector("th") !== null,
		}),
	);
	return rows.length === 0 ? tidy(childrenOf(element, context)) : tableOf(rows);
}

/** A table's row: its cells' Markdown, and whether it is the table's head. */
type Row = { readonly cells: readonly string[]; readonly head: boolean };

function tableOf(rows: readonly Row[]): string {
	const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
	const lines = rows.map(({ cells }) => line(cells));
	const first = rows[0];
	if (first?.head === true) lines.splice(1, 0, line(first.cells.map(() => "---")));
	return lines.join("\n");
}

/** The rows of `table` a selection inside it covers, each cell in its column: what isn't selected is empty. */
function rowsIn(table: Element, range: Range): Row[] {
	const rows = Array.from(table.querySelectorAll("tr"))
		.map((row) => ({
			cells: Array.from(row.children).map((cell) => cellOf(partOf(cell, range), { list: undefined })),
			head: row.querySelector("th") !== null,
		}))
		.filter(({ cells }) => cells.some((cell) => cell !== ""));
	// The columns with nothing selected at either side are left out.
	const from = Math.min(...rows.map(({ cells }) => cells.findIndex((cell) => cell !== "")));
	const to = Math.max(...rows.map(({ cells }) => cells.findLastIndex((cell) => cell !== "")));
	return rows.map(({ cells, head }) => ({ cells: cells.slice(from, to + 1), head }));
}

/** What `range` covers of what `element` holds. */
function partOf(element: Element, range: Range): Node {
	const part = document.createRange();
	part.selectNodeContents(element);
	if (!range.intersectsNode(element)) part.collapse();
	else {
		if (part.compareBoundaryPoints(Range.START_TO_START, range) < 0)
			part.setStart(range.startContainer, range.startOffset);
		if (part.compareBoundaryPoints(Range.END_TO_END, range) > 0) part.setEnd(range.endContainer, range.endOffset);
	}
	return part.cloneContents();
}

function cellOf(content: Node, context: Context): string {
	return oneLine(childrenOf(content, context)).replaceAll("|", "\\|");
}

/** `text` inside `mark` on both sides, the spaces at its edges kept outside (`** a**` isn't emphasis). */
function wrapped(text: string, mark: string): string {
	const words = text.trim();
	if (words === "") return text;
	const start = text.slice(0, text.length - text.trimStart().length);
	const end = text.slice(text.trimEnd().length);
	return `${start}${mark}${words}${mark}${end}`;
}

/** `code` as a code span, its fence longer than any run of backticks in it. */
export function codeSpan(code: string): string {
	const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
	const fence = "`".repeat(longest + 1);
	const pad = code.startsWith("`") || code.endsWith("`") ? " " : "";
	return `${fence}${pad}${code}${pad}${fence}`;
}

/** `code` as a fenced block in `language` (none: untagged), its fence longer than any run of backticks in it. */
export function fenced(code: string, language = ""): string {
	const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length));
	const fence = "`".repeat(longest + 1);
	return `${fence}${language}\n${code.replace(/\n+$/, "")}\n${fence}`;
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** Blank lines at most one at a time, no spaces at lines' ends, none at either end. */
function tidy(text: string): string {
	return text
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
