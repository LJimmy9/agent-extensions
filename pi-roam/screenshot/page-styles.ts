// A document's stylesheets as one text for the picture (`capture.ts`), where the page's own rules lay the copy out
// again. What such a picture can't know is settled here, by the live page: media queries (a picture has no pointer and
// no preferences) are kept or dropped, `:root` and the pseudo-classes of the moment (`:hover`, `:focus`…) become the
// marks the copy carries (`page-copy.ts`), `env(…)` insets and window units become lengths, and every file a rule that
// applies names (a font in use, a mask, a background) goes in as a data address, as a picture loads nothing.

import { Reads } from "./reads.ts";

/** The copy's attribute naming what an element is at the moment: `root`, `hover`, `focus`… */
export const MARK = "data-jl-shot";

/** The pseudo-classes a copy can't have of itself: each is a mark on the elements that match it now. */
export const MOMENT = ["hover", "active", "focus", "focus-visible", "focus-within", "modal", "target"] as const;

/** `:root` and the pseudo-classes of the moment in a selector: never a pseudo-element's, nor an escaped class's. */
const MARKED = new RegExp(`(?<![:\\\\])(?::${["root", ...MOMENT].join("|:")})(?![\\w-])`, "g");
const PSEUDO_ELEMENTS = /::[\w-]+(?:\([^)]*\))?|(?<!\\):(?:before|after|first-line|first-letter)\b/g;
/** A `url(…)` as a rule's text holds it: quoted (with escapes) or bare. */
const URLS = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^"')\s]*))\s*\)/g;

/** The address of a file as the picture can hold it: a data address; `undefined` where it can't be had. */
export type Inline = (url: string) => Promise<string | undefined>;

/** One stylesheet of a page: its text as written, and what its addresses are relative to. */
type Sheet = { readonly css: string; readonly base: string };

/** `doc`'s stylesheets as they apply now, in their order, as one text; each file they name as a data address. */
export async function readStyles(doc: Document, inline: Inline, settle: Settle, signal: AbortSignal): Promise<string> {
	const rules = new Rules(doc, settle);
	const sheets = await Promise.all(
		[...doc.styleSheets, ...doc.adoptedStyleSheets].map((sheet) => readSheet(sheet, doc.baseURI, rules, signal)),
	);
	const texts = sheets.flat().map(({ css, base }) => inlineUrls(rules.read(css), base, inline));
	return (await Promise.all(texts)).join("\n");
}

/** The texts of files read before: a page's stylesheets are named by their content. */
const written = new Reads();

/**
 * `sheet`'s text, after what it imports. As written, not as `cssText` gives it: a browser drops a shorthand made of a
 * variable (`font: var(--ui)`) from there once a longhand beside it says more.
 */
async function readSheet(sheet: CSSStyleSheet, within: string, rules: Rules, signal: AbortSignal): Promise<Sheet[]> {
	if (sheet.disabled || !rules.applies(sheet.media.mediaText)) return [];
	const base = sheet.href ?? within;
	const imported: Sheet[] = [];
	let listed = "";
	try {
		for (const rule of sheet.cssRules) {
			if (rule.constructor.name !== "CSSImportRule") listed += rule.cssText;
			else {
				const { media, layerName, styleSheet } = rule as CSSImportRule;
				if (styleSheet === null || !rules.applies(media.mediaText)) continue;
				for (const { css, base: at } of await readSheet(styleSheet, base, rules, signal))
					imported.push({ css: layerName === null ? css : `@layer ${layerName}{${css}}`, base: at });
			}
		}
	} catch {
		// Another origin's stylesheet: its rules can't be read.
		return [];
	}
	let css: string | undefined;
	const { href } = sheet;
	if (href !== null) {
		css = await written.get(href, signal, () => readText(href, signal));
	} else css = sheet.ownerNode?.textContent ?? undefined;
	return [...imported, { css: css || listed, base }];
}

async function readText(url: string, signal: AbortSignal): Promise<string | undefined> {
	try {
		const response = await fetch(url, { signal });
		return response.ok ? await response.text() : undefined;
	} catch {
		return undefined;
	}
}

/** `css` with each `url(…)`, relative to `base`, as a data address; a reference into the page (`#id`) stays. */
export async function inlineUrls(css: string, base: string, inline: Inline): Promise<string> {
	const found = new Map<string, string>();
	for (const match of css.matchAll(URLS)) {
		const written = unescaped(match[1] ?? match[2] ?? match[3] ?? "");
		if (written === "" || written.startsWith("#") || written.startsWith("data:")) continue;
		found.set(match[0], written);
	}
	if (found.size === 0) return css;
	const files = new Map<string, string>();
	await Promise.all(
		[...found].map(async ([text, written]) => {
			const url = URL.parse(written, base)?.href;
			const data = url === undefined ? undefined : await inline(url);
			files.set(text, `url("${data ?? "data:,"}")`);
		}),
	);
	return css.replace(URLS, (text) => files.get(text) ?? text);
}

function unescaped(text: string): string {
	return text.replace(/\\(.)/g, "$1");
}

/** Text of a stylesheet with the lengths only the live page knows as they are now. */
export type Settle = (css: string) => string;

/** A length of the window's (`100dvh`), its number and its unit; or an address, which may hold anything. */
const WINDOW_LENGTHS = /url\([^)]*\)|(?<![\w-])(-?\d*\.?\d+)([dsl]?v(?:w|h|i|b|min|max))\b/g;

/**
 * Settles `doc`'s lengths, `width` by `height` being its window: `env(…)` insets (a phone's safe areas, an app window's
 * title bar) and window units, both of which a picture has its own of.
 */
export function settler(doc: Document, width: number, height: number): Settle {
	const insets = new Map<string, string | undefined>();
	const units = new Map<string, number>();
	const inset = (name: string) => {
		if (!insets.has(name)) insets.set(name, measured(doc, name));
		return insets.get(name);
	};
	const unit = (name: string) => {
		let length = units.get(name);
		if (length === undefined) {
			// Written left to right, as the page: an inline length is a width.
			const across = /w$|i$/.test(name) ? width : /min$/.test(name) ? Math.min(width, height) : height;
			length = (/^[sl]/.test(name) ? windowLength(doc, name) : across) / 100;
			if (/max$/.test(name)) length = Math.max(width, height) / 100;
			units.set(name, length);
		}
		return length;
	};
	return (css) =>
		(css.includes("env(") ? settleInsets(css, inset) : css).replace(
			WINDOW_LENGTHS,
			(text, count: string | undefined, name: string) =>
				count === undefined ? text : `${Number(count) * unit(name)}px`,
		);
}

/** `css` with each `env(…)` the page has a length for as that length. */
function settleInsets(css: string, lengthOf: (name: string) => string | undefined): string {
	let out = "";
	let from = 0;
	for (let at = css.indexOf("env("); at !== -1; at = css.indexOf("env(", from)) {
		// The end of its parentheses: a fallback may hold more.
		let end = at + 4;
		for (let depth = 1; depth > 0 && end < css.length; end++) {
			if (css[end] === "(") depth++;
			else if (css[end] === ")") depth--;
		}
		const name = /^env\(\s*([\w-]+)/.exec(css.slice(at, end))?.[1];
		const length = name === undefined ? undefined : lengthOf(name);
		// Without a length the page itself takes the fallback, whose own `env(…)` is settled next.
		out += css.slice(from, at) + (length ?? "env(");
		from = length === undefined ? at + 4 : end;
	}
	return out + css.slice(from);
}

/** How long a hundred of a window's unit is: a phone's smallest and largest window differ from the one it shows. */
function windowLength(doc: Document, unit: string): number {
	return probed(doc, (style) => {
		style.paddingTop = `100${unit}`;
	}).top;
}

/** The length the page has for `env(name)`: with two fallbacks, both sides come out the same. */
function measured(doc: Document, name: string): string | undefined {
	const { top, bottom } = probed(doc, (style) => {
		style.paddingTop = `env(${name}, 1px)`;
		style.paddingBottom = `env(${name}, 2px)`;
	});
	return top === bottom ? `${top}px` : undefined;
}

/** The paddings that `set` gives an element of `doc`, taken away again before anything is painted. */
function probed(
	doc: Document,
	set: (style: CSSStyleDeclaration) => void,
): { readonly top: number; readonly bottom: number } {
	const probe = doc.createElement("div");
	const { style } = probe;
	style.position = "fixed";
	style.visibility = "hidden";
	set(style);
	doc.body.append(probe);
	const { paddingTop, paddingBottom } = getComputedStyle(probe);
	probe.remove();
	return { top: Number.parseFloat(paddingTop) || 0, bottom: Number.parseFloat(paddingBottom) || 0 };
}

/** `selector` with what only the live page knows as marks, each as specific as what it stands for. */
export function markedSelector(selector: string): string {
	return selector.replace(MARKED, (pseudo) => `[${MARK}~="${pseudo.slice(1)}"]`);
}

/** A stylesheet's next piece: a comment, a string, an escape, an address, a bracket or a run of anything else. */
const TOKEN =
	/\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\\[\s\S]|url\(\s*[^"'\s)][^)]*\)|[^{};"'()/\\u]+|[\s\S]/g;

/** One document's rules as a picture of it takes them (see the file's head). */
class Rules {
	readonly #doc: Document;
	readonly #media = new Map<string, boolean>();
	readonly #settle: Settle;
	/** The fonts in use, as their rules are known by (`fontKey`). */
	readonly #fonts = new Set<string>();

	constructor(doc: Document, settle: Settle) {
		this.#doc = doc;
		this.#settle = settle;
		for (const { status, family, weight, style, unicodeRange } of doc.fonts)
			if (status === "loaded") this.#fonts.add(fontKey(family, weight, style, unicodeRange));
	}

	/** Whether media query `query` matches the live page. */
	applies(query: string): boolean {
		if (query.trim() === "") return true;
		let matches = this.#media.get(query);
		if (matches === undefined) {
			matches = (this.#doc.defaultView ?? window).matchMedia(query).matches;
			this.#media.set(query, matches);
		}
		return matches;
	}

	/** Stylesheet text `css`, settled by the live page. */
	read(css: string): string {
		const tokens = css.match(TOKEN) ?? [];
		return this.#settle(this.#block(tokens, { at: 0 }, false));
	}

	/** The rules and declarations from `cursor` to the end of their block; `nested`: in a style rule's. */
	#block(tokens: readonly string[], cursor: { at: number }, nested: boolean): string {
		let out = "";
		let head = "";
		let depth = 0;
		while (cursor.at < tokens.length) {
			const token = tokens[cursor.at++]!;
			if (token.startsWith("/*")) continue;
			if (token === "(") depth++;
			else if (token === ")") depth = Math.max(0, depth - 1);
			if (depth > 0 || (token !== ";" && token !== "{" && token !== "}")) {
				head += token;
				continue;
			}
			if (token === "}") return out + head;
			if (token === ";") {
				// An import is read as its own stylesheet (`readSheet`).
				if (!/^\s*@(?:import|charset)\b/.test(head)) out += `${head};`;
			} else out += this.#rule(head.trim(), tokens, cursor, nested);
			head = "";
		}
		return out + head;
	}

	#rule(head: string, tokens: readonly string[], cursor: { at: number }, nested: boolean): string {
		const name = /^@[\w-]+/.exec(head)?.[0].toLowerCase();
		const styled = name === undefined && !/^--[\w-]+\s*:/.test(head);
		const body = this.#block(tokens, cursor, nested || styled);
		switch (name) {
			case undefined:
				if (!styled) return `${head}{${body}}`;
				// A file is loaded for the picture only where its rule applies to something now.
				if (body.trim() === "" || (body.includes("url(") && !nested && !this.#used(head))) return "";
				return `${markedSelector(head)}{${body}}`;
			case "@media":
				return this.applies(head.slice(name.length).trim()) ? body : "";
			case "@supports":
				return CSS.supports(head.slice(name.length).trim()) ? body : "";
			case "@font-face":
				return this.#fonts.has(declaredFontKey(body)) ? `${head}{${body}}` : "";
			// The copy moves nothing: what moves shows as it stands now (`page-copy.ts`).
			case "@keyframes":
			case "@-webkit-keyframes":
			case "@starting-style":
			case "@view-transition":
			case "@page":
				return "";
			default:
				return `${markedSelector(head)}{${body}}`;
		}
	}

	#used(selector: string): boolean {
		try {
			return this.#doc.querySelector(selector.replace(PSEUDO_ELEMENTS, "") || "*") !== null;
		} catch {
			// Not a selector by itself without its pseudo-elements: kept.
			return true;
		}
	}
}

/** The key of the font that `@font-face` declarations `body` declare (see `fontKey`). */
function declaredFontKey(body: string): string {
	const read = (name: string, initial: string) =>
		new RegExp(`(?:^|;)\\s*${name}\\s*:([^;]*)`, "i").exec(body)?.[1]?.trim() ?? initial;
	return fontKey(
		read("font-family", ""),
		read("font-weight", "normal"),
		read("font-style", "normal"),
		read("unicode-range", "U+0-10FFFF"),
	);
}

/** A font by its family, weight, style and range, however a stylesheet or a browser writes them. */
function fontKey(family: string, weight: string, style: string, range: string): string {
	const plain = (text: string) => text.replace(/["'\s]/g, "").toLowerCase();
	const weights = plain(weight).replace("normal", "400").replace("bold", "700");
	const ranges = plain(range).replace(/(u\+|-)0+(?=[0-9a-f])/g, "$1");
	return [plain(family), weights, plain(style), ranges].join("|");
}
