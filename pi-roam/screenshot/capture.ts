// A picture of the page as it looks now, made on the page itself: a phone's browser has no way to record its screen for
// a page (no `getDisplayMedia`). The page is copied at once (`page-copy.ts`) with the rules that apply to it
// (`page-styles.ts`) into one SVG, which holds all it needs, drawn on a canvas and written as a PNG. Nothing leaves the
// browser: the only requests are the page's own fonts and pictures, from where the page has them.

import { copyPage, escaped } from "./page-copy.ts";
import { type Inline, readStyles, settler } from "./page-styles.ts";
import { Reads } from "./reads.ts";

/** At most this many device pixels per CSS pixel, and this many in all (Safari refuses a canvas over 16.7 million). */
const MOST_SCALE = 3;
const MOST_PIXELS = 12_000_000;
/**
 * The waits before each drawing of `settled`, in milliseconds. In Safari a page with pictures in it needs more, the
 * more so the larger they are together (from `LARGE` characters of data addresses on).
 */
const WAITS = [0, 40, 80, 160, 320, 640];
const PICTURES_WAITS = [0, 50, 60, 120, 250, 400, 800];
const LARGE_WAITS = [0, 100, 150, 250, 400, 800];
const LARGE = 200_000;

/** How long a picture may take, in milliseconds: a request of its own may never be answered. */
const MOST_TIME = 10_000;

/** Whether this is Safari, or any browser on an iPhone or iPad, which all draw as it does. */
const SAFARI = typeof navigator !== "undefined" && navigator.vendor.startsWith("Apple");

export type CaptureOptions = {
	/** What stands in the place of a framed page that can't be read. */
	readonly frameLabel: string;
	/** Gives the picture up. */
	readonly signal?: AbortSignal | undefined;
};

/** What of the page shows, in its layout's CSS pixels: less than all of it over a phone's keyboard, or zoomed in. */
type Shown = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/**
 * The page as it looks at the call, as a PNG. The copy is made before this returns; what loads and draws comes after, and
 * ends after `MOST_TIME`: what is still asked for is let go, and the promise rejects (`tookTooLong`).
 */
export async function capture(options: CaptureOptions): Promise<Blob> {
	const ending = new AbortController();
	const { signal } = ending;
	const given = () => ending.abort(options.signal?.reason);
	options.signal?.addEventListener("abort", given, { once: true });
	// Raced, not only aborted: a browser may be stuck where no signal reaches (an image that never decodes).
	const late = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
	const timer = setTimeout(() => ending.abort(new DOMException("the picture took too long", LATE)), MOST_TIME);
	try {
		return await Promise.race([picture(options, signal), late]);
	} finally {
		clearTimeout(timer);
		options.signal?.removeEventListener("abort", given);
	}
}

/** Reads what pictures of this page need besides the page (its stylesheets, its fonts) once it is at rest. */
export function warm(): void {
	if (warmed) return;
	warmed = true;
	const { signal } = new AbortController();
	setTimeout(() => {
		const read = () =>
			void readStyles(
				document,
				(url) => readOnce(url, signal),
				(css) => css,
				signal,
			).catch(() => {
				// The picture reads them itself then, and says what went wrong.
			});
		if (typeof requestIdleCallback === "function") requestIdleCallback(read, { timeout: 5000 });
		else read();
	}, AT_REST);
}

let warmed = false;
/** How long after a camera first shows the page is taken to be at rest, in milliseconds. */
const AT_REST = 1500;

const LATE = "TimeoutError";

/** Whether a picture failed as its time was up. */
export function tookTooLong(error: unknown): boolean {
	return error instanceof DOMException && error.name === LATE;
}

async function picture(options: CaptureOptions, signal: AbortSignal): Promise<Blob> {
	const { clientWidth: width, clientHeight: height } = document.documentElement;
	const view = window.visualViewport;
	const zoom = view?.scale ?? 1;
	const shown: Shown =
		view === null
			? { x: 0, y: 0, width, height }
			: {
					x: view.offsetLeft,
					y: view.offsetTop,
					width: Math.min(view.width, width),
					height: Math.min(view.height, height),
				};
	const scale = Math.min(devicePixelRatio * zoom, MOST_SCALE, Math.sqrt(MOST_PIXELS / (shown.width * shown.height)));
	const canvas = await draw(document, width, height, shown, scale, options, signal);
	return new Promise((resolve, reject) =>
		canvas.toBlob((blob) => (blob === null ? reject(new Error("no PNG")) : resolve(blob)), "image/png"),
	);
}

/** `doc`, `width` by `height`, the part `shown` of it on a canvas. */
async function draw(
	doc: Document,
	width: number,
	height: number,
	shown: Shown,
	scale: number,
	options: CaptureOptions,
	signal: AbortSignal,
): Promise<HTMLCanvasElement> {
	const inline: Inline = (url) => readOnce(url, signal);
	const backdrop = backdropOf(doc);
	const rootSize = getComputedStyle(doc.documentElement).fontSize;
	const settle = settler(doc, width, height);
	const { pieces, rules } = copyPage(doc, width, height, {
		...options,
		inline,
		settle,
		scale,
		drawFrame: async (inner, w, h) =>
			(await draw(inner, w, h, { x: 0, y: 0, width: w, height: h }, scale, options, signal)).toDataURL(),
	});
	const styles = readStyles(doc, inline, settle, signal);
	const [body, css] = await Promise.all([Promise.all(pieces), styles]);
	// Let go, a file reads as missing: no picture without it.
	signal.throwIfAborted();
	const still = "*,*::before,*::after{animation:none!important;transition:none!important}";
	const [wide, high] = [Math.round(width * scale), Math.round(height * scale)];
	// Safari stands a drawing on whole CSS pixels and loses its hairlines when it is scaled up afterwards: there it is
	// laid out in the picture's own pixels. The others lay it out as the page, exactly, whatever it is scaled to.
	const zoom = SAFARI ? scale : 1;
	const [drawnWide, drawnHigh] = zoom === 1 ? [width, height] : [wide, high];
	const svg = [
		// A root's font size is what `rem` counts by.
		`<svg xmlns="http://www.w3.org/2000/svg" width="${drawnWide}" height="${drawnHigh}" style="font-size:${rootSize}">`,
		`<style>${escaped(css + still + rules + registered(doc))}</style>`,
		`<foreignObject x="0" y="0" width="${drawnWide}" height="${drawnHigh}">`,
		`<div xmlns="http://www.w3.org/1999/xhtml" style="zoom:${zoom}">`,
		...body,
		"</div></foreignObject></svg>",
	].join("");
	const image = new Image();
	image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	await image.decode();
	const canvas = document.createElement("canvas");
	canvas.width = Math.round(shown.width * scale);
	canvas.height = Math.round(shown.height * scale);
	const context = canvas.getContext("2d");
	if (context === null) throw new Error("no canvas");
	const drawing = await settled(image, width, height, picturesIn(svg));
	context.fillStyle = backdrop;
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.drawImage(drawing, -Math.round(shown.x * scale), -Math.round(shown.y * scale), wide, high);
	if (drawing instanceof ImageBitmap) drawing.close();
	return canvas;
}

/**
 * `image`, `pictures` characters of pictures in it, once it draws the same twice. Safari says that an SVG is ready before the pictures in it are, and draws it
 * without them (or blank) at first: its first drawing only starts them, so there the first two say nothing. Safari
 * draws by way of a bitmap, as many pixels as the drawing has: drawn on a canvas itself, its shadows are upside down and
 * its inner ones gone. (Elsewhere a bitmap has the page's pixels, fewer than the picture's.)
 */
async function settled(
	image: HTMLImageElement,
	width: number,
	height: number,
	pictures: number,
): Promise<CanvasImageSource> {
	const probe = document.createElement("canvas");
	probe.width = Math.min(480, width);
	probe.height = Math.round((probe.width * height) / width);
	const context = probe.getContext("2d", { willReadFrequently: true });
	if (context === null) return image;
	const slow = SAFARI && pictures > 0;
	const told = slow ? 2 : 1;
	const waits = !slow ? WAITS : pictures < LARGE ? PICTURES_WAITS : LARGE_WAITS;
	let drawing: CanvasImageSource = image;
	let last: Uint32Array | undefined;
	for (const [at, wait] of waits.entries()) {
		if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
		if (drawing instanceof ImageBitmap) drawing.close();
		if (SAFARI) drawing = await createImageBitmap(image);
		context.clearRect(0, 0, probe.width, probe.height);
		context.drawImage(drawing, 0, 0, probe.width, probe.height);
		const now = new Uint32Array(context.getImageData(0, 0, probe.width, probe.height).data.buffer);
		const same = at >= told && last?.every((pixel, index) => pixel === now[index]) === true;
		// All one colour is no page yet.
		if (same && now.some((pixel) => pixel !== now[0])) break;
		last = now;
	}
	return drawing;
}

/** How much of `svg` is pictures, in characters. */
function picturesIn(svg: string): number {
	let size = 0;
	for (const [address] of svg.matchAll(/data:image\/[^&"')]*/g)) size += address.length;
	return size;
}

/**
 * The properties the page's scroll areas register by script (Base UI's): no stylesheet declares them, and a mask made
 * of them needs their initial value.
 */
function registered(doc: Document): string {
	const style = getComputedStyle(doc.documentElement);
	return ["y-start", "y-end", "x-start", "x-end"]
		.map((edge) => `--scroll-area-overflow-${edge}`)
		.filter((name) => style.getPropertyValue(name) !== "")
		.map((name) => `@property ${name}{syntax:"<length>";inherits:false;initial-value:0px}`)
		.join("");
}

/** What shows behind the page where nothing is painted. */
function backdropOf(doc: Document): string {
	for (const element of [doc.documentElement, doc.body]) {
		const colour = getComputedStyle(element).backgroundColor;
		if (colour !== "" && colour !== "transparent" && !/^rgba\(.*, 0\)$/.test(colour)) return colour;
	}
	return getComputedStyle(doc.documentElement).colorScheme.includes("dark") ? "#000" : "#fff";
}

/** The files of the pictures made on this page, by address. */
const files = new Reads();

function readOnce(url: string, signal: AbortSignal): Promise<string | undefined> {
	return files.get(url, signal, () => readFile(url, signal));
}

async function readFile(url: string, signal: AbortSignal): Promise<string | undefined> {
	try {
		const response = await fetch(url, { signal });
		if (!response.ok) return undefined;
		const blob = await response.blob();
		return await new Promise<string | undefined>((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result as string);
			reader.onerror = () => resolve(undefined);
			reader.readAsDataURL(blob);
		});
	} catch {
		// Not there, or not this page's to read: the picture goes without it.
		return undefined;
	}
}
