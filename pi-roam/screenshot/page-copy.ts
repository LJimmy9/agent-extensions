// A document's elements as text for the picture (`capture.ts`): a copy of what shows now, read in one go, so it is the
// page of that moment however long the rest takes. The page's own rules lay it out again (`page-styles.ts`), so an
// element is its tag, its attributes and what no rule says: where it is scrolled to, what is typed or ticked in it,
// what an animation made of it, the pixels of a picture or a canvas, and which pseudo-classes of the moment it matches.
//
// A picture runs no script and scrolls nothing. A scrolled element's children are moved by its scroll position instead
// (relative positions, which a text's own parts take too), what sticks stands where it stuck, and a row whose content
// the browser left out for being far away keeps only its size.

import { type Inline, inlineUrls, MARK, MOMENT, type Settle } from "./page-styles.ts";

/** What marks the plugin's own elements on the page: they keep their room, and never show in a picture. */
export const OWN = "data-jl-screenshot";

/** A piece of the copy: its text, or what it becomes once a file is read. */
export type Piece = string | Promise<string>;

export type CopyOptions = {
	readonly inline: Inline;
	/** What stands in the place of a frame that can't be read (another site's, a sandboxed widget). */
	readonly frameLabel: string;
	/** A readable frame's document as a picture's data address. */
	readonly drawFrame: (doc: Document, width: number, height: number) => Promise<string | undefined>;
	readonly settle: Settle;
	/** The picture's pixels per CSS pixel. */
	readonly scale: number;
};

/** `doc`'s `<html>` as XHTML, `width` by `height` CSS pixels; `rules`: what of it only a stylesheet can say. */
export function copyPage(
	doc: Document,
	width: number,
	height: number,
	options: CopyOptions,
): { readonly pieces: Piece[]; readonly rules: string } {
	const copier = new Copier(doc, width, height, options);
	copier.html();
	return { pieces: copier.out, rules: copier.rules };
}

const XHTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";
/** Never shown, or meaningless in a picture. */
const LEFT_OUT = new Set([
	"script",
	"noscript",
	"template",
	"style",
	"link",
	"meta",
	"title",
	"base",
	"head",
	"source",
]);
/** Attributes that load, run or open something. */
const DROPPED = /^(?:on.*|autofocus|popover|srcset|sizes|loading|nonce|srcdoc)$/;
const NAME = /^[A-Za-z_][\w.-]*$/;
/** How far around the page a far-away row still counts as shown, in pixels. */
const NEAR = 64;
/** How many elements a hidden part may hold and still be copied (a rule may ask what it `:has`). */
const HIDDEN_KEPT = 60;

/** A child moved by its parent's scroll position: what stands absolutely in it may have stood in what holds it. */
type Moved = { readonly element: Element; readonly rect: DOMRect; readonly wasStatic: boolean };

class Copier {
	readonly out: Piece[] = [];
	rules = "";
	readonly #view: Window & typeof globalThis;
	readonly #marks = new Map<Element, string[]>();
	readonly #still = new Map<Element, string[]>();
	/** How many scrolled elements the one being copied is in. */
	#scrollers = 0;
	#custom: ReadonlyMap<string, ReadonlySet<string>> | undefined;

	readonly doc: Document;
	readonly width: number;
	readonly height: number;
	readonly options: CopyOptions;

	constructor(doc: Document, width: number, height: number, options: CopyOptions) {
		this.doc = doc;
		this.width = width;
		this.height = height;
		this.options = options;
		this.#view = doc.defaultView as Window & typeof globalThis;
		this.#mark(doc.documentElement, "root");
		for (const name of MOMENT) for (const element of doc.querySelectorAll(`:${name}`)) this.#mark(element, name);
		this.#holdStill();
	}

	html(): void {
		const { documentElement: html, body, scrollingElement } = this.doc;
		const { scrollLeft: x, scrollTop: y } = scrollingElement ?? html;
		// The picture's own box is the window: what the page places against the window is placed against this.
		const box = `display:block;position:relative;box-sizing:border-box;margin:0;inline-size:auto;width:${this.width}px;height:${this.height}px;overflow:hidden`;
		this.#open(html, "html", [important(box), ...(this.#still.get(html) ?? [])], ` xmlns="${XHTML}"`);
		const moved = x === 0 && y === 0 ? [] : [important(`position:relative;top:${-y}px;left:${-x}px`)];
		this.#open(body, "body", [...moved, ...(this.#still.get(body) ?? [])]);
		this.#children(body, undefined, XHTML);
		// What a page puts beside its body (a portal into <html>) shows too.
		this.out.push("</body>");
		for (const child of html.children)
			if (child !== body && !LEFT_OUT.has(child.localName)) this.#element(child, undefined, XHTML);
		this.out.push("</html>");
	}

	#mark(element: Element, name: string): void {
		const names = this.#marks.get(element);
		if (names === undefined) this.#marks.set(element, [name]);
		else names.push(name);
	}

	/** Every animation's and transition's value now, for the copy to hold: a picture would start them over. */
	#holdStill(): void {
		const pseudo = new Map<string, number>();
		for (const animation of this.doc.getAnimations()) {
			const { effect } = animation;
			if (!(effect instanceof this.#view.KeyframeEffect) || effect.target === null) continue;
			const { target, pseudoElement } = effect;
			const style = this.#view.getComputedStyle(target, pseudoElement);
			const names = new Set<string>();
			for (const frame of effect.getKeyframes())
				for (const name of Object.keys(frame)) {
					if (name === "offset" || name === "computedOffset" || name === "easing" || name === "composite")
						continue;
					names.add(cssName(name));
				}
			// Safari's keyframes leave out custom properties: they are read from the page's rules.
			if (animation instanceof this.#view.CSSAnimation)
				for (const name of this.#keyframes(animation.animationName)) names.add(name);
			const css = [...names]
				.map((name) => [name, style.getPropertyValue(name)] as const)
				.filter(([, value]) => value !== "")
				.map(([name, value]) => `${name}:${value}!important`)
				.join(";");
			if (css === "") continue;
			if (pseudoElement === null) {
				const own = this.#still.get(target);
				if (own === undefined) this.#still.set(target, [css]);
				else own.push(css);
			} else {
				const name = `still-${pseudo.size}`;
				pseudo.set(name, 0);
				this.#mark(target, name);
				this.rules += `[${MARK}~="${name}"]${pseudoElement}{${css}}`;
			}
		}
	}

	/** The custom properties each `@keyframes` of the page sets, by its name; read once an animation runs. */
	#keyframes(animation: string): ReadonlySet<string> {
		this.#custom ??= customKeyframes(this.doc);
		return this.#custom.get(animation) ?? new Set();
	}

	#children(parent: Element, moved: Moved | undefined, namespace: string): void {
		for (const node of parent.childNodes) this.#node(node, moved, namespace);
	}

	#node(node: ChildNode, moved: Moved | undefined, namespace: string): void {
		if (node.nodeType === Node.TEXT_NODE) this.out.push(escaped(node.nodeValue ?? ""));
		else if (node.nodeType === Node.ELEMENT_NODE) this.#element(node as Element, moved, namespace);
	}

	/** `element` and what it holds; `scroll`: how far its parent is scrolled, for a child of a scrolled one. */
	#element(element: Element, moved: Moved | undefined, namespace: string, scroll?: Scroll): void {
		const name = element.localName;
		if (LEFT_OUT.has(name) || !NAME.test(name)) return;
		if (element.namespaceURI !== XHTML) {
			this.#drawing(element, namespace);
			return;
		}
		const style = this.#view.getComputedStyle(element);
		const css: string[] = [];
		if (element.hasAttribute(OWN)) {
			// The plugin's own: over the page, left out; in it, its room only.
			if (style.position === "fixed" || style.display === "none") return;
			css.push("visibility:hidden!important");
		}
		if (style.display === "none") {
			this.#open(element, name, css);
			if (element.getElementsByTagName("*").length <= HIDDEN_KEPT) this.#children(element, undefined, XHTML);
			this.#close(name);
			return;
		}
		const still = this.#still.get(element);
		if (still !== undefined) css.push(...still);
		const inside = this.#place(element, style, moved, scroll, css);
		const skipped = style.getPropertyValue("content-visibility") === "auto";
		if (skipped) css.push("content-visibility:visible!important");
		if ((skipped || (this.#scrollers > 0 && standsAlone(style))) && !this.#near(element)) {
			// Scrolled away: its size as it is, so what shows stands where it does, whatever is above it.
			css.push(important(`contain:strict;box-sizing:border-box;${sizeOf(element)}`));
			this.#open(element, name, css);
			this.#close(name);
			return;
		}
		if (skipped) css.push("contain:layout style paint!important");
		switch (name) {
			case "img":
			case "canvas":
			case "video":
				this.#pixels(element as Drawable, style, css);
				return;
			case "iframe":
			case "embed":
			case "object":
				this.#frame(element, style, css);
				return;
			case "input": {
				const input = element as HTMLInputElement;
				const ticked = input.type === "checkbox" || input.type === "radio";
				if (input.type === "file") break;
				this.#open(
					element,
					name,
					css,
					ticked ? (input.checked ? ' checked=""' : "") : ` value="${escaped(input.value)}"`,
					ticked ? CHECKED : VALUE,
				);
				this.#close(name);
				return;
			}
			case "textarea":
				this.#open(element, name, css);
				this.out.push(escaped((element as HTMLTextAreaElement).value));
				this.#close(name);
				return;
			case "option":
				this.#open(element, name, css, (element as HTMLOptionElement).selected ? ' selected=""' : "", SELECTED);
				this.#children(element, undefined, XHTML);
				this.#close(name);
				return;
		}
		const { scrollLeft: x, scrollTop: y } = element;
		// A bar over the content shows only while the person scrolls; one with its own room shows.
		for (const [axis, value, gutter] of [
			["x", style.overflowX, gutterOf(element as HTMLElement, style, "x")],
			["y", style.overflowY, gutterOf(element as HTMLElement, style, "y")],
		] as const)
			if (value === "auto" || value === "scroll")
				css.push(`overflow-${axis}:${gutter ? "scroll" : "hidden"}!important`);
		this.#open(element, name, css);
		if (x === 0 && y === 0) this.#children(element, inside, XHTML);
		else this.#scrolled(element, { x, y });
		this.#close(name);
	}

	/** The children of an element scrolled by `scroll`, each moved by it. */
	#scrolled(parent: Element, scroll: Scroll): void {
		this.#scrollers++;
		for (const node of parent.childNodes) {
			if (node.nodeType === Node.TEXT_NODE) {
				const text = node.nodeValue ?? "";
				if (text.trim() === "") this.out.push(escaped(text));
				else this.out.push(`<span style="${relative(-scroll.x, -scroll.y)}">${escaped(text)}</span>`);
			} else if (node.nodeType === Node.ELEMENT_NODE) this.#element(node as Element, undefined, XHTML, scroll);
		}
		this.#scrollers--;
	}

	/** Adds to `css` where `element` stands as the live page has it; answers what its own content stands in. */
	#place(
		element: Element,
		style: CSSStyleDeclaration,
		moved: Moved | undefined,
		scroll: Scroll | undefined,
		css: string[],
	): Moved | undefined {
		const { position } = style;
		if (position === "fixed") return undefined;
		const x = -(scroll?.x ?? 0);
		const y = -(scroll?.y ?? 0);
		if (position === "absolute") {
			if (scroll !== undefined) css.push(`translate:${x}px ${y}px!important`);
			else if (moved?.wasStatic && element instanceof this.#view.HTMLElement) {
				const { offsetParent } = element;
				if (offsetParent !== null && offsetParent !== moved.element && offsetParent.contains(moved.element)) {
					// It stood in what holds the moved child, which now is what it stands in.
					const rect = element.getBoundingClientRect();
					const left = rect.left - moved.rect.left - moved.element.clientLeft - pixels(style.marginLeft);
					const top = rect.top - moved.rect.top - moved.element.clientTop - pixels(style.marginTop);
					css.push(important(`inset:auto;top:${top}px;left:${left}px;${sizeOf(element)};box-sizing:border-box`));
				}
			}
			return undefined;
		}
		if (position.endsWith("sticky")) {
			const by = stuckBy(element as HTMLElement);
			if (scroll !== undefined || by.x !== 0 || by.y !== 0) css.push(relative(by.x + x, by.y + y));
			return undefined;
		}
		if (position === "relative") {
			if (scroll !== undefined) css.push(relative(pixels(style.left) + x, pixels(style.top) + y));
			return undefined;
		}
		if (scroll === undefined) return moved;
		css.push(relative(x, y));
		return { element, rect: element.getBoundingClientRect(), wasStatic: true };
	}

	#near(element: Element): boolean {
		const { top, bottom, left, right } = element.getBoundingClientRect();
		return bottom > -NEAR && top < this.height + NEAR && right > -NEAR && left < this.width + NEAR;
	}

	/** An SVG or MathML element: laid out by its attributes and the page's rules alone. */
	#drawing(element: Element, namespace: string): void {
		const own = element.namespaceURI ?? SVG;
		const css = this.#still.get(element) ?? [];
		const name = element.localName;
		this.#open(element, name, css, own === namespace ? "" : ` xmlns="${own}"`);
		for (const node of element.childNodes) {
			if (node.nodeType === Node.TEXT_NODE) this.out.push(escaped(node.nodeValue ?? ""));
			else if (node.nodeType === Node.ELEMENT_NODE) {
				const child = node as Element;
				if (child.namespaceURI === XHTML) {
					// Back in HTML (a `<foreignObject>`'s content): its own namespace again.
					this.out.push(`<div xmlns="${XHTML}" style="display:contents">`);
					this.#element(child, undefined, XHTML);
					this.#close("div");
				} else this.#drawing(child, own);
			}
		}
		this.#close(name);
	}

	/** A picture, a canvas or a video's frame, as the pixels it shows. */
	#pixels(element: Drawable, style: CSSStyleDeclaration, css: string[]): void {
		const { localName: name } = element;
		const box = name === "video" ? "div" : name;
		const data = this.#near(element) ? this.#drawn(element) : undefined;
		css.push(important(`width:${style.width};height:${style.height}`));
		if (name === "img") {
			this.#open(element, name, css, ` src="${data ?? "data:,"}"`, PICTURE);
		} else {
			// A canvas keeps its name, which the page's rules may go by: without scripts it is a box, and its pixels fill
			// it. A video would show controls of its own.
			const fit =
				name === "canvas" || style.objectFit === "fill"
					? "100% 100%"
					: style.objectFit === "cover"
						? "cover"
						: "contain";
			if (style.display === "inline") css.push("display:inline-block!important");
			if (data !== undefined)
				css.push(
					// Quoted apart from the rest: a data address holds semicolons.
					`background-image:url("${data}")!important`,
					important(
						`background-repeat:no-repeat;background-position:center;background-origin:content-box;background-size:${fit}`,
					),
				);
			this.#open(element, box, css, "", PICTURE);
		}
		this.#close(box);
	}

	#drawn(element: Drawable): string | undefined {
		const canvas = this.doc.createElement("canvas");
		const { width: shownWidth, height: shownHeight } = element.getBoundingClientRect();
		const video = element instanceof this.#view.HTMLVideoElement;
		const image = element instanceof this.#view.HTMLImageElement;
		const width = (video ? element.videoWidth : image ? element.naturalWidth : element.width) || shownWidth;
		const height = (video ? element.videoHeight : image ? element.naturalHeight : element.height) || shownHeight;
		// No more pixels than show; a drawing (SVG), which has no pixels of its own, as many as show.
		const drawing = image && /\.svg(?:$|[?#])|^data:image\/svg/.test(element.currentSrc);
		const fit = Math.max(shownWidth / width, shownHeight / height) * this.options.scale;
		const by = drawing ? fit : Math.min(1, fit);
		canvas.width = Math.round(width * by);
		canvas.height = Math.round(height * by);
		if (canvas.width === 0 || canvas.height === 0) return undefined;
		try {
			canvas.getContext("2d")?.drawImage(element, 0, 0, canvas.width, canvas.height);
			return canvas.toDataURL();
		} catch {
			// Another site's picture, or a broken one.
			return undefined;
		}
	}

	/** A framed page: its own picture where it can be read, else a quiet box saying it isn't in the picture. */
	#frame(element: Element, style: CSSStyleDeclaration, css: string[]): void {
		const doc = readable(element);
		const width = element.clientWidth;
		const height = element.clientHeight;
		const drawn =
			doc === undefined || !this.#near(element) || width === 0 || height === 0
				? undefined
				: this.options.drawFrame(doc, width, height).catch(() => undefined);
		const flows = style.display.startsWith("inline") ? "inline-flex" : "flex";
		// Its place as the page's rules for frames give it, which a box of another name doesn't get.
		for (const name of PLACE) css.push(`${name}:${style.getPropertyValue(name)}!important`);
		css.push(important(`display:${flows};box-sizing:border-box;${sizeOf(element)}`));
		this.#open(element, "div", css, "", PICTURE);
		const { frameLabel } = this.options;
		const label = `<span style="${PLACEHOLDER}">${escaped(frameLabel)}</span>`;
		this.out.push(
			drawn === undefined
				? label
				: drawn.then((data) =>
						data === undefined
							? label
							: `<img alt="" src="${data}" style="display:block;width:${width}px;height:${height}px"/>`,
					),
		);
		this.#close("div");
	}

	/** The start of `element` as a `name`: its attributes but `without`, its style with `css` after its own, `extra`. */
	#open(element: Element, name: string, css: readonly string[], extra = "", without?: ReadonlySet<string>): void {
		this.out.push(`<${name}${extra}`);
		let own = "";
		for (const { name: attribute, value } of element.attributes) {
			if (attribute === "style") own = value;
			else if (attribute === "xlink:href") this.#href(element, value);
			else if (!NAME.test(attribute) || DROPPED.test(attribute) || without?.has(attribute)) continue;
			else if (attribute === "xmlns") continue;
			else if (attribute === "href" && element.namespaceURI === SVG) this.#href(element, value);
			else this.out.push(` ${attribute}="${escaped(value)}"`);
		}
		const marks = this.#marks.get(element);
		if (marks !== undefined) this.out.push(` ${MARK}="${marks.join(" ")}"`);
		const text = this.options.settle([own.replace(/;\s*$/, ""), ...css].filter((part) => part !== "").join(";"));
		if (text.includes("url("))
			this.out.push(
				inlineUrls(text, this.doc.baseURI, this.options.inline).then((ready) => ` style="${escaped(ready)}"`),
			);
		else if (text !== "") this.out.push(` style="${escaped(text)}"`);
		this.out.push(">");
	}

	/** An SVG reference: into the page as it is, a picture's file as a data address. */
	#href(element: Element, value: string): void {
		if (value.startsWith("#") || value.startsWith("data:") || element.localName === "a")
			this.out.push(` href="${escaped(value)}"`);
		else if (element.localName === "image")
			this.out.push(
				this.options
					.inline(new URL(value, this.doc.baseURI).href)
					.then((data) => (data === undefined ? "" : ` href="${data}"`)),
			);
	}

	#close(name: string): void {
		this.out.push(`</${name}>`);
	}
}

type Scroll = { readonly x: number; readonly y: number };
type Drawable = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement;

const CHECKED = new Set(["checked"]);
const VALUE = new Set(["value"]);
const SELECTED = new Set(["selected"]);
const PICTURE = new Set(["src", "alt", "width", "height", "poster", "controls", "allow", "sandbox", "data", "type"]);

const PLACE = [
	"position",
	"inset",
	"margin",
	"z-index",
	"flex",
	"align-self",
	"grid-area",
	"border",
	"border-radius",
	"overflow",
	"opacity",
	"transform",
	"background-color",
	"visibility",
];

/** Where a frame can't be read: a quiet box in the page's own colours. */
const PLACEHOLDER = [
	"flex:1",
	"display:flex",
	"align-items:center",
	"justify-content:center",
	"box-sizing:border-box",
	"padding:12px",
	"text-align:center",
	"color:var(--semantic-color-text-secondary,GrayText)",
	"background:var(--semantic-color-background-surface,Canvas)",
	"border:1px dashed var(--semantic-color-border-secondary,GrayText)",
	"font:var(--semantic-typography-ui-secondary,12px sans-serif)",
].join(";");

function customKeyframes(doc: Document): ReadonlyMap<string, ReadonlySet<string>> {
	const found = new Map<string, Set<string>>();
	const read = (rules: CSSRuleList) => {
		for (const rule of rules) {
			if (rule.constructor.name === "CSSKeyframesRule") {
				const { name, cssText } = rule as CSSKeyframesRule;
				const names = found.get(name) ?? new Set();
				for (const [, custom] of cssText.matchAll(/[{;]\s*(--[\w-]+)\s*:/g)) names.add(custom!);
				found.set(name, names);
			} else if ("cssRules" in rule) read(rule.cssRules as CSSRuleList);
		}
	};
	for (const sheet of doc.styleSheets)
		try {
			read(sheet.cssRules);
		} catch {
			// Another origin's stylesheet: its rules can't be read.
		}
	return found;
}

/** The document in a frame, where this page may read it and it shows a page. */
function readable(frame: Element): Document | undefined {
	try {
		const doc = (frame as HTMLIFrameElement).contentDocument;
		return doc?.body?.firstChild && doc.contentType === "text/html" && doc.defaultView !== null ? doc : undefined;
	} catch {
		return undefined;
	}
}

/**
 * How far a sticky element stands from its own place: read by letting it go for a moment (before anything is painted).
 */
function stuckBy(element: HTMLElement): Scroll {
	const stuck = element.getBoundingClientRect();
	const { style } = element;
	const [value, priority] = [style.getPropertyValue("position"), style.getPropertyPriority("position")];
	const inset = ["top", "right", "bottom", "left"].map(
		(side) => [side, style.getPropertyValue(side), style.getPropertyPriority(side)] as const,
	);
	const had = element.hasAttribute("style");
	style.setProperty("position", "relative", "important");
	for (const [side] of inset) style.setProperty(side, "auto", "important");
	const free = element.getBoundingClientRect();
	style.setProperty("position", value, priority);
	for (const [side, was, how] of inset) style.setProperty(side, was, how);
	if (!had) element.removeAttribute("style");
	return { x: stuck.left - free.left, y: stuck.top - free.top };
}

/** Whether an element's size and place don't change with its content gone: no margin of its content reaches out of it. */
function standsAlone(style: CSSStyleDeclaration): boolean {
	if (/^(?:flex|grid|flow-root)$/.test(style.display)) return true;
	return style.display === "block" && pixels(style.paddingTop) > 0 && pixels(style.paddingBottom) > 0;
}

/** Whether a scroller's bar on `axis` takes room beside its content (never a phone's, which lies over it). */
function gutterOf(element: HTMLElement, style: CSSStyleDeclaration, axis: "x" | "y"): boolean {
	return axis === "y"
		? element.offsetWidth - element.clientWidth - pixels(style.borderLeftWidth) - pixels(style.borderRightWidth) >= 2
		: element.offsetHeight - element.clientHeight - pixels(style.borderTopWidth) - pixels(style.borderBottomWidth) >=
				2;
}

/** An element's border box, before any transform. */
function sizeOf(element: Element): string {
	const box = element as HTMLElement;
	const rect = element.getBoundingClientRect();
	// `offsetWidth` is whole pixels: the exact size where nothing scales it.
	const exact = (whole: number, measured: number) => (Math.abs(whole - measured) < 1 ? measured : whole);
	return `width:${exact(box.offsetWidth, rect.width)}px;height:${exact(box.offsetHeight, rect.height)}px;min-width:0;min-height:0;max-width:none;max-height:none`;
}

function relative(x: number, y: number): string {
	return important(`position:relative;inset:auto;top:${y}px;left:${x}px`);
}

function important(css: string): string {
	return css
		.split(";")
		.map((declaration) => `${declaration}!important`)
		.join(";");
}

function pixels(value: string): number {
	return Number.parseFloat(value) || 0;
}

/** A keyframe's property (`backgroundColor`, `--fade`, `cssOffset`) by its CSS name. */
function cssName(name: string): string {
	if (name.startsWith("--")) return name;
	if (name === "cssOffset") return "offset";
	if (name === "cssFloat") return "float";
	return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/^(webkit|moz|ms)-/, "-$1-");
}

/** `text` in an attribute or between tags of XML, without the control characters XML refuses. */
export function escaped(text: string): string {
	return (
		text
			// biome-ignore lint/suspicious/noControlCharactersInRegex: exactly what XML refuses.
			.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
			.toWellFormed()
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			// In an attribute, XML would read each of these as a space.
			.replace(/[\t\n\r]/g, (space) => `&#${space.charCodeAt(0)};`)
	);
}
