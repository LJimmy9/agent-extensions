// The page's colours for Neovim: Pi's own tokens, resolved by the browser and made opaque, so that whatever look the page
// has (light, dark, another plugin's) is Neovim's too. What is meant to be read is moved toward the text's colour until
// it can be.

import type { NeovimColors } from "./ui/index.ts";

export type Rgb = readonly [red: number, green: number, blue: number];

/** The tokens read, by the name Neovim's configuration knows them by; each has a fallback for a look that lacks it. */
const TOKENS = {
	bg: "--semantic-color-background-canvas",
	fg: "--semantic-color-text-primary",
	muted: "--semantic-color-text-secondary",
	surface: "--semantic-color-background-surface",
	raised: "--semantic-color-background-fill-ghost-neutral-hover",
	border: "--semantic-color-border-secondary",
	accent: "--semantic-color-text-link",
	negative: "--semantic-color-text-negative",
	warning: "--semantic-color-text-warning",
	positive: "--semantic-color-text-positive",
	info: "--semantic-color-text-information",
	comment: "--semantic-color-text-code-comment",
	keyword: "--semantic-color-text-code-keyword",
	string: "--semantic-color-text-code-string",
	func: "--semantic-color-text-code-function",
	type: "--semantic-color-text-code-type",
	number: "--semantic-color-text-code-number",
	variable: "--semantic-color-text-code-variable",
	punctuation: "--semantic-color-text-code-punctuation",
} as const;

export type Token = keyof typeof TOKENS;
const NAMES = Object.keys(TOKENS) as Token[];
/** Read as text: at least 4.5:1 on the background. */
const READ: readonly Token[] = NAMES.filter((name) => !["bg", "fg", "surface", "raised", "border"].includes(name));

/** The page's colours where `element` stands. */
export function readColors(element: HTMLElement): NeovimColors {
	// All at once, in one hidden box: the browser works the styles out a single time.
	const box = document.createElement("div");
	box.style.display = "none";
	for (const name of NAMES) {
		const probe = document.createElement("i");
		probe.style.color = `var(${TOKENS[name]})`;
		box.append(probe);
	}
	element.append(box);
	const computed = [...box.children].map((probe) => getComputedStyle(probe).color);
	box.remove();
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 1;
	const pen = canvas.getContext("2d", { willReadFrequently: true });
	const over = (colors: readonly string[]): Rgb => {
		if (pen === null) return [128, 128, 128];
		// Painted, not parsed: the browser knows every way to write a colour, and mixes half-transparent ones.
		for (const color of colors) {
			pen.fillStyle = color;
			pen.fillRect(0, 0, 1, 1);
		}
		const [red = 0, green = 0, blue = 0] = pen.getImageData(0, 0, 1, 1).data;
		return [red, green, blue];
	};
	const bg = computed[NAMES.indexOf("bg")] as string;
	const read = Object.fromEntries(NAMES.map((name, i) => [name, over(["#fff", bg, computed[i] as string])]));
	return colorsFrom(read as Record<Token, Rgb>);
}

/** What Neovim gets of the page's opaque colours. */
export function colorsFrom(read: Readonly<Record<Token, Rgb>>): NeovimColors {
	const { bg, fg, surface, accent } = read;
	const dark = luminance(bg) < 0.18;
	const text = Object.fromEntries(READ.map((name) => [name, hex(legible(read[name], fg, [bg], 4.5))]));
	return {
		...(text as Record<(typeof READ)[number], string>),
		dark,
		bg: hex(bg),
		fg: hex(fg),
		surface: hex(surface),
		raised: hex(read.raised),
		border: hex(read.border),
		faint: hex(legible(mix(read.muted, bg, 0.3), fg, [bg, surface], 3)),
		selection: hex(mix(bg, accent, dark ? 0.26 : 0.34)),
	} as NeovimColors;
}

/** `color`, moved toward `fg` by the smallest step that gives it `ratio` on every one of `grounds`. */
export function legible(color: Rgb, fg: Rgb, grounds: readonly Rgb[], ratio: number): Rgb {
	for (let part = 0; part < 1; part += 0.05) {
		const moved = mix(color, fg, part);
		if (grounds.every((ground) => contrast(moved, ground) >= ratio)) return moved;
	}
	return fg;
}

/** `part` of `b` in `a`. */
export function mix(a: Rgb, b: Rgb, part: number): Rgb {
	const at = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * part);
	return [at(0), at(1), at(2)];
}

export function contrast(a: Rgb, b: Rgb): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (light + 0.05) / (dark + 0.05);
}

function luminance(color: Rgb): number {
	const [red, green, blue] = color.map((value) => {
		const part = value / 255;
		return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function hex(color: Rgb): string {
	return `#${color.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Calls `changed` when the page's look may have: a theme switch, the device's own dark and light, a plugin's look. */
export function watchLook(changed: () => void): () => void {
	let frame = 0;
	const soon = () => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(changed);
	};
	const scheme = matchMedia("(prefers-color-scheme: dark)");
	scheme.addEventListener("change", soon);
	const marks = new MutationObserver(soon);
	marks.observe(document.documentElement, { attributes: true });
	marks.observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });
	// A look's style sheet comes after its mark does.
	const sheets = new MutationObserver(soon);
	sheets.observe(document.head, { childList: true });
	document.head.addEventListener("load", soon, { capture: true });
	return () => {
		cancelAnimationFrame(frame);
		scheme.removeEventListener("change", soon);
		marks.disconnect();
		sheets.disconnect();
		document.head.removeEventListener("load", soon, { capture: true });
	};
}
