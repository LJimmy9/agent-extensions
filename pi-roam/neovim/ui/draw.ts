// The grid as DOM. A row is one element: rectangles behind, one SVG with every line, icon and underline, and the text in
// runs of one look, each put at its own column. Text is drawn by the browser in the page's own font; what a font can't
// do well (lines that join, icons, cells of a fixed width for foreign characters) is done here. Positions of rectangles
// and lines are rounded to device pixels by column, so neighbours always share an edge.

import { Frames, LEFT_CORNERS } from "./frames.ts";
import type { Grid, Highlight, Row, Underline } from "./grid.ts";
import { ICON_GRID, ICON_STROKE, type Icon, iconOf } from "./icons.ts";
import { type Box, insideOf, isDrawn, outsideOf, rect, shapeOf } from "./lines.ts";

const SVG = "http://www.w3.org/2000/svg";

/** The page's code font, as Pi's own code uses it; the rest is for a page without Pi's tokens. */
const FONT =
	"var(--semantic-typography-code-secondary, 14px/1.43 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)";
/** The space around the grid, as in Pi's terminal. */
const PADDING =
	"var(--semantic-dimension-space-padding-xx-small, 4px) var(--semantic-dimension-space-padding-x-small, 8px)";

/** Past any pane's right edge, where the drawing is cut off. */
const BEYOND = 16384;

/** A highlight as it is drawn: colours with defaults filled in and swapped for `reverse`. */
interface Look {
	readonly fg: string;
	/** Undefined: the grid's own background, which needs no drawing. */
	readonly bg: string | undefined;
	readonly sp: string;
	readonly bold: boolean;
	readonly italic: boolean;
	readonly strike: boolean;
	readonly underline: Underline | undefined;
}

interface Metrics {
	/** A cell's width, seldom a whole number. */
	readonly cell: number;
	readonly row: number;
	/** From a row's top to the letters' foot. */
	readonly baseline: number;
	/** Where the first cell begins. */
	readonly x: number;
	readonly y: number;
	readonly pixel: number;
	readonly fontSize: number;
	readonly font: string;
	/** What a letter of the heavy or slanted face is wider than the plain one: taken off again, or columns drift. */
	readonly wider: { readonly bold: number; readonly italic: number; readonly both: number };
	readonly cols: number;
	readonly rows: number;
}

/** How a text that is not plain ASCII takes its cells. */
interface Fit {
	/** It is exactly as wide as its cells: it goes along in a run. */
	readonly joins: boolean;
	/** Its size, below 1 for one that is wider than its cells. */
	readonly scale: number;
}

const APART: Fit = { joins: false, scale: 1 };

export class Screen {
	readonly root: HTMLElement;
	readonly grid: Grid;
	metrics: Metrics | undefined;
	/** What stands in for colours Neovim names none for. */
	fallback: { fg: string; bg: string };
	readonly #stage: HTMLElement;
	readonly #cursor: HTMLElement;
	readonly #top: SVGSVGElement;
	readonly #probe: HTMLElement;
	readonly #pen: CanvasRenderingContext2D | null;
	readonly #nodes = new WeakMap<Row, HTMLElement>();
	#shown = new Set<Row>();
	#places = new WeakMap<HTMLElement, number>();
	#looks = new Map<number, Look>();
	#fits = new Map<string, Fit>();
	#cursorSign = "";
	/** Composed text stands over the cursor and shows its own. */
	covered = false;
	#topRow: Row | undefined;
	/** Rows with pieces of frames in them: they are drawn by what is around them. */
	#framed = new WeakSet<Row>();
	#frames: Frames | undefined;
	/** The row whose background goes on to the pane's foot. */
	#lowest: HTMLElement | undefined;

	constructor(root: HTMLElement, grid: Grid, fallback: { fg: string; bg: string }) {
		this.root = root;
		this.grid = grid;
		this.fallback = fallback;
		Object.assign(root.style, {
			position: "absolute",
			inset: "0",
			overflow: "hidden",
			font: FONT,
			letterSpacing: "0",
			fontVariantLigatures: "none",
			fontKerning: "none",
			fontFeatureSettings: '"calt" 0, "liga" 0',
			whiteSpace: "pre",
			textAlign: "left",
			direction: "ltr",
			userSelect: "none",
			touchAction: "none",
			cursor: "default",
			color: fallback.fg,
			background: fallback.bg,
			contain: "strict",
		} satisfies Partial<CSSStyleDeclaration>);
		root.style.setProperty("-webkit-user-select", "none");
		root.style.setProperty("-webkit-touch-callout", "none");
		root.style.setProperty("-webkit-tap-highlight-color", "transparent");
		// Pi's font is Retina-thin by the page's own smoothing; text here must look the same, so nothing is set for it.
		this.#stage = div("position:absolute;inset:0");
		this.#stage.setAttribute("aria-hidden", "true");
		this.#top = svg("position:absolute;left:0;top:0;width:100%;overflow:hidden;pointer-events:none");
		this.#cursor = div("position:absolute;overflow:hidden;pointer-events:none;display:none");
		this.#cursor.setAttribute("data-neovim-cursor", "");
		this.#probe = div("position:absolute;visibility:hidden;left:0;top:0;pointer-events:none");
		this.#stage.append(this.#top, this.#cursor);
		root.append(this.#stage, this.#probe);
		this.#pen = document.createElement("canvas").getContext("2d");
	}

	/** Measures the font and the room; whether anything drawn has to be drawn again. Nothing changes without room. */
	measure(): boolean {
		const { root } = this;
		const width = root.clientWidth;
		const height = root.clientHeight;
		if (width === 0 || height === 0) return false;
		const probe = this.#probe;
		const count = 100;
		const face = (style: string) => {
			const span = document.createElement("span");
			span.style.cssText = `display:inline-block;${style}`;
			span.textContent = "0".repeat(count);
			return span;
		};
		const faces = ["", "font-weight:bold", "font-style:italic", "font-weight:bold;font-style:italic"].map(face);
		const foot = document.createElement("span");
		foot.style.cssText = "display:inline-block;width:0;height:0";
		const line = div("");
		line.append(faces[0] as HTMLElement, foot);
		const pad = div(`padding:${PADDING}`);
		probe.replaceChildren(line, ...faces.slice(1), pad);
		const style = getComputedStyle(probe);
		const size = (element: HTMLElement) => Number.parseFloat(getComputedStyle(element).width) / count;
		const [plain, bold, italic, both] = faces.map(size) as [number, number, number, number];
		const pixel = 1 / (window.devicePixelRatio || 1);
		const fontSize = Number.parseFloat(style.fontSize);
		const lineHeight = Number.parseFloat(style.lineHeight) || fontSize * 1.43;
		// Whole pixels: on fractions, the rows' rounding would open and close gaps between them.
		const row = Math.max(1, snap(Math.max(lineHeight, fontSize), Math.max(pixel, pixel * Math.round(1 / pixel))));
		probe.style.lineHeight = `${row}px`;
		const baseline = foot.getBoundingClientRect().bottom - line.getBoundingClientRect().top;
		// Read before the probe is emptied: a computed style is live, and that of a removed element is blank.
		const { paddingLeft, paddingTop, paddingRight, paddingBottom } = getComputedStyle(pad);
		const [padLeft, padTop, right, bottom] = [paddingLeft, paddingTop, paddingRight, paddingBottom].map(
			Number.parseFloat,
		) as [number, number, number, number];
		probe.replaceChildren();
		probe.style.lineHeight = "";
		// The pane may stand between two device pixels: the grid starts on one all the same.
		const at = root.getBoundingClientRect();
		const x = snap(at.left + padLeft, pixel) - at.left;
		const rows = Math.max(3, Math.floor((height - padTop - bottom) / row + 0.001));
		// What is left over of the height goes above the first row, where it is mere background: below the last, it would
		// cut the status line off the pane's edge.
		const y = snap(at.top + Math.max(padTop, height - bottom - rows * row), pixel) - at.top;
		const last = this.metrics;
		const font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
		const next: Metrics = {
			cell: plain,
			row,
			baseline,
			x,
			y,
			pixel,
			fontSize,
			font,
			wider: { bold: bold - plain, italic: italic - plain, both: both - plain },
			cols: Math.max(12, Math.floor((width - x - right) / plain + 0.001)),
			rows,
		};
		this.metrics = next;
		const same = (["cell", "row", "baseline", "x", "y", "pixel", "font"] as const).every(
			(key) => last?.[key] === next[key],
		);
		if (same) return false;
		this.#stage.style.lineHeight = `${row}px`;
		this.forget();
		return true;
	}

	/** Draws everything anew next time: other letters or colours. */
	forget(): void {
		this.#fits.clear();
		this.#looks.clear();
		this.#cursorSign = "";
		for (const row of this.grid.rows) row.drawn = false;
	}

	/** Draws what changed since the last picture. */
	draw(focused: boolean): void {
		const { grid, metrics } = this;
		if (metrics === undefined) return;
		if (grid.restyled) {
			grid.restyled = false;
			this.forget();
		}
		const background = grid.bg === undefined ? this.fallback.bg : hex(grid.bg);
		if (this.root.style.background !== background) this.root.style.background = background;
		this.#frames = undefined;
		this.#findFrames();
		const topDrawn = grid.rows[0]?.drawn && grid.rows[0] === this.#topRow;
		this.#topRow = grid.rows[0];
		const shown = new Set(grid.rows);
		for (const row of this.#shown) if (!shown.has(row)) this.#nodes.get(row)?.remove();
		const fresh: HTMLElement[] = [];
		for (const [at, row] of grid.rows.entries()) {
			let node = this.#nodes.get(row);
			if (node === undefined) {
				node = div("position:absolute;left:0;right:0;contain:layout style");
				this.#nodes.set(row, node);
			}
			if (!this.#shown.has(row)) fresh.push(node);
			const lowest = at === grid.rows.length - 1;
			if (lowest !== (node === this.#lowest)) row.drawn = false;
			if (lowest) this.#lowest = node;
			if (this.#places.get(node) !== at || !row.drawn) {
				node.style.top = `${metrics.y + at * metrics.row}px`;
				node.style.height = `${metrics.row}px`;
				if (this.#places.get(node) !== at) node.dataset.neovimRow = String(at);
				this.#places.set(node, at);
			}
			if (row.drawn) continue;
			node.replaceChildren(...this.#cells(row, 0, grid.cols, metrics, undefined, at));
			row.drawn = true;
		}
		if (fresh.length > 0) this.#top.before(...fresh);
		this.#shown = shown;
		if (topDrawn !== true) this.#drawTop(metrics);
		this.drawCursor(focused);
	}

	/** A change in or beside a row with pieces of a frame draws all such rows anew: each is read off the others. */
	#findFrames(): void {
		const { rows } = this.grid;
		let changed = false;
		for (const [at, row] of rows.entries()) {
			if (row.drawn) continue;
			const had = this.#framed.has(row);
			const has = Frames.touches(row);
			if (has) this.#framed.add(row);
			else this.#framed.delete(row);
			changed ||= had || has || this.#isFramed(rows[at - 1]) || this.#isFramed(rows[at + 1]);
		}
		if (!changed) return;
		for (const row of rows) if (this.#framed.has(row)) row.drawn = false;
	}

	#isFramed(row: Row | undefined): boolean {
		return row !== undefined && this.#framed.has(row);
	}

	/** Lines between windows that begin in the first row go up to the pane's edge, over the space above the grid. */
	#drawTop(metrics: Metrics): void {
		const row = this.grid.rows[0];
		const paths: SVGPathElement[] = [];
		for (const [col, char] of (row?.chars ?? []).entries()) {
			if (char !== "│" && char !== "┃") continue;
			const box = this.#box(col, 1, metrics);
			paths.push(filled(shapeOf(char.charCodeAt(0), box).path, this.#look(row?.hls[col] ?? 0).fg));
		}
		this.#top.style.height = `${metrics.y}px`;
		this.#top.replaceChildren(...paths);
	}

	/** The colour the cursor has where it stands. */
	get cursorColor(): string {
		const { cursor, mode, rows, highlights } = this.grid;
		const own = mode.highlight === 0 ? undefined : highlights.get(mode.highlight);
		if (own?.fg === undefined && own?.bg === undefined) return this.#look(rows[cursor.row]?.hls[cursor.col] ?? 0).fg;
		const look = this.#look(mode.highlight);
		return look.bg ?? look.fg;
	}

	/** The cursor over its cell: a block with the letter in it, a bar or an underline; hollow without the keyboard. */
	drawCursor(focused: boolean): void {
		const { grid, metrics } = this;
		const cursor = this.#cursor;
		const { row: at, col } = grid.cursor;
		const row = grid.rows[at];
		const { mode } = grid;
		const own = mode.highlight === 0 ? undefined : grid.highlights.get(mode.highlight);
		if (
			metrics === undefined ||
			row === undefined ||
			col >= grid.cols ||
			grid.busy ||
			own?.blend === 100 ||
			this.covered
		) {
			if (this.#cursorSign !== "none") cursor.style.display = "none";
			this.#cursorSign = "none";
			return;
		}
		const char = row.chars[col] ?? " ";
		const highlight = row.hls[col] ?? 0;
		const sign = [
			at,
			col,
			char,
			row.chars[col + 1] === "",
			highlight,
			mode.shape,
			mode.percent,
			mode.highlight,
			focused,
		].join();
		if (sign === this.#cursorSign) return;
		this.#cursorSign = sign;
		const cell = this.#look(highlight);
		// A cursor without colours of its own swaps those of its cell.
		const colors = own?.fg === undefined && own?.bg === undefined ? undefined : this.#look(mode.highlight);
		const paper = this.root.style.background;
		const fill = colors === undefined ? cell.fg : (colors.bg ?? colors.fg);
		const ink = colors === undefined ? (cell.bg ?? paper) : colors.bg === undefined ? paper : colors.fg;
		const { pixel } = metrics;
		const cells = row.chars[col + 1] === "" ? 2 : 1;
		const left = this.#edge(col, metrics);
		const width = this.#edge(col + cells, metrics) - left;
		const top = metrics.y + at * metrics.row;
		const line = (percent: number, of: number) => Math.max(snap(2, pixel), snap((of * percent) / 100, pixel));
		const place = (x: number, y: number, w: number, h: number) =>
			`position:absolute;pointer-events:none;overflow:hidden;box-sizing:border-box;left:${x}px;top:${y}px;width:${w}px;height:${h}px;`;
		if (!focused) {
			cursor.style.cssText = `${place(left, top, width, metrics.row)}border:${snap(1, pixel) || pixel}px solid ${fill}`;
			cursor.replaceChildren();
		} else if (mode.shape === "vertical") {
			cursor.style.cssText = `${place(left, top, Math.min(width, line(mode.percent, metrics.cell)), metrics.row)}background:${fill}`;
			cursor.replaceChildren();
		} else if (mode.shape === "horizontal") {
			const height = line(mode.percent, metrics.row);
			cursor.style.cssText = `${place(left, top + metrics.row - height, width, height)}background:${fill}`;
			cursor.replaceChildren();
		} else {
			cursor.style.cssText = `${place(left, top, width, metrics.row)}background:${fill}`;
			const inner = div(`position:absolute;top:0;left:${-left}px;width:${left + width}px;height:${metrics.row}px`);
			inner.append(...this.#cells(row, col, col + cells, metrics, { ...cell, fg: ink, sp: ink, bg: undefined }));
			cursor.replaceChildren(inner);
		}
	}

	/** Where cell `col` of row `row` is, for what is put over the grid. */
	place(row: number, col: number): { left: number; top: number } {
		const { metrics } = this;
		if (metrics === undefined) return { left: 0, top: 0 };
		return { left: this.#edge(col, metrics), top: metrics.y + row * metrics.row };
	}

	/** The cell at a point of the window; past an edge, the cell at that edge. */
	cellAt(x: number, y: number): { row: number; col: number } {
		const { metrics, grid } = this;
		if (metrics === undefined) return { row: 0, col: 0 };
		const at = this.root.getBoundingClientRect();
		const within = (value: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(value)));
		return {
			row: within((y - at.top - metrics.y) / metrics.row, grid.rows.length),
			col: within((x - at.left - metrics.x) / metrics.cell, grid.cols),
		};
	}

	/** The left edge of column `col`, on a device pixel. */
	#edge(col: number, metrics: Metrics): number {
		return metrics.x + snap(col * metrics.cell, metrics.pixel);
	}

	#box(col: number, cells: number, metrics: Metrics): Box {
		const { pixel, row } = metrics;
		return { left: this.#edge(col, metrics), top: 0, right: this.#edge(col + cells, metrics), bottom: row, pixel };
	}

	/** Cells `from` to `to` of `row`, all in one look for the cursor's. */
	#cells(row: Row, from: number, to: number, metrics: Metrics, only?: Look, at = 0): Element[] {
		const { chars, hls } = row;
		const last = this.grid.cols;
		const behind = new Map<string, string>();
		const texts: HTMLElement[] = [];
		const paths = new Map<string, string>();
		const line = (color: string, opacity: number, path: string) => {
			const key = opacity === 1 ? color : `${color};${opacity}`;
			paths.set(key, (paths.get(key) ?? "") + path);
		};
		const icons: SVGElement[] = [];

		// The last row's backgrounds go down to the pane's edge, too.
		const floor = at === this.grid.rows.length - 1 ? BEYOND : metrics.row;
		// Backgrounds, one rectangle for as long as the colour holds. The outer ones run on to the pane's edges.
		const outside =
			only === undefined
				? this.#outside(at, metrics, floor, (color, path, own) => line(own ? `${color};1` : color, 1, path))
				: undefined;
		const ground = (col: number) => (outside?.has(col) ? outside.get(col) : this.#look(hls[col] as number).bg);
		for (let col = from; col < to && only === undefined; ) {
			const bg = ground(col);
			let end = col + 1;
			while (end < to && ground(end) === bg) end++;
			if (bg !== undefined) {
				const left = col === 0 ? 0 : this.#edge(col, metrics);
				const right = end === last ? BEYOND : this.#edge(end, metrics);
				behind.set(bg, (behind.get(bg) ?? "") + rect(left, 0, right, floor));
			}
			col = end;
		}

		let run = "";
		let runAt = from;
		let runLook: Look | undefined;
		/** Characters drawn elsewhere: in the row's text, but not on the screen. */
		let silent = "";
		const closeSilent = () => {
			if (silent === "") return;
			const span = document.createElement("span");
			span.style.display = "none";
			span.textContent = silent;
			texts.push(span);
			silent = "";
		};
		const close = () => {
			if (run === "") return;
			texts.push(this.#text(run, runAt, runLook ?? this.#look(0), metrics));
			run = "";
			runLook = undefined;
		};
		for (let col = from; col < to; ) {
			const look = only ?? this.#look(hls[col] as number);
			const char = chars[col] as string;
			const cells = chars[col + 1] === "" ? 2 : 1;
			const code = char.charCodeAt(0);
			if (look.underline !== undefined || look.strike) this.#rules(line, look, col, cells, metrics);
			if (char.length === 1 && isDrawn(code)) {
				close();
				silent += char;
				// A long line in one piece.
				let end = col + 1;
				while (
					code === 0x2500 &&
					look.underline === undefined &&
					!look.strike &&
					end < to &&
					chars[end] === char &&
					hls[end] === hls[col]
				)
					end++;
				silent += char.repeat(end - col - 1);
				let box = this.#box(col, end - col, metrics);
				// A line between windows goes on to the pane's edges.
				if ((code === 0x2500 || code === 0x2501) && only === undefined)
					box = { ...box, left: col === 0 ? 0 : box.left, right: end === last ? BEYOND : box.right };
				const { path, opacity } = shapeOf(code, box);
				line(look.fg, opacity, path);
				col = end;
				continue;
			}
			const icon = iconOf(char);
			if (icon !== undefined) {
				close();
				silent += char;
				icons.push(this.#icon(icon, col, look.fg, metrics));
				col++;
				continue;
			}
			closeSilent();
			const plain = char.length === 1 && code >= 0x20 && code < 0x7f;
			const fit = plain ? undefined : this.#fit(char, cells, metrics);
			if (fit?.joins === false) {
				close();
				texts.push(this.#alone(char, col, cells, look, fit.scale, metrics));
			} else {
				// A space takes any look: it only has to keep its place, and fewer runs draw faster.
				if (run !== "" && char !== " " && runLook !== undefined && !sameLetters(look, runLook)) close();
				if (run === "") runAt = col;
				if (char !== " ") runLook ??= look;
				run += char;
			}
			col += cells;
		}
		close();
		closeSilent();

		if (behind.size === 0 && paths.size === 0 && icons.length === 0) return texts;
		const drawing = svg(`position:absolute;left:0;top:0;width:100%;height:${metrics.row}px;overflow:visible`);
		// Not as boxes: a browser may round those another way than the lines they meet.
		for (const [color, path] of behind) drawing.append(filled(path, color));
		for (const [key, path] of paths) {
			const [color, opacity] = key.split(";") as [string, string | undefined];
			const shape = filled(path, color);
			if (opacity !== undefined) shape.setAttribute("fill-opacity", opacity);
			drawing.append(shape);
		}
		drawing.append(...icons);
		return [drawing, ...texts];
	}

	/**
	 * A window's surface ends at the line around it: fills what is inside, and returns by column what the cells have
	 * behind that.
	 */
	#outside(
		at: number,
		metrics: Metrics,
		floor: number,
		/** `apart`: not in one shape with others, which could cancel out where they overlap. */
		fill: (color: string, path: string, apart?: boolean) => void,
	): Map<number, string | undefined> | undefined {
		const row = this.grid.rows[at];
		if (row === undefined || !this.#framed.has(row)) return undefined;
		this.#frames ??= new Frames(this.grid.rows, this.grid.cols, (highlight) => this.#look(highlight).bg);
		const paper = this.root.style.background;
		const behind = new Map<number, string | undefined>();
		for (const [col, { part, first, second, joins, meets }] of this.#frames.outside(at)) {
			const char = row.chars[col] as string;
			const own = this.#look(row.hls[col] as number).bg;
			const box = this.#box(col, 1, metrics);
			// A corner's outside is a strip beside it and the half above or below it, which lies behind both.
			const corner = part === "corner";
			const upper = "╭╮┌┐".includes(char);
			const side = part !== "corner" ? part : LEFT_CORNERS.includes(char) ? "left" : "right";
			const [back, other] = corner && !upper ? [second, first] : [first, second];
			if (first !== own || second !== own) {
				behind.set(col, back);
				const whole = part === "left" || part === "right" ? { ...box, bottom: floor } : box;
				fill(own ?? paper, insideOf(part, char.charCodeAt(0), whole));
				if (back !== other) fill(other ?? paper, outsideOf(side, corner && !upper ? "first" : "second", box));
			}
			// A line that reaches a round corner goes on through it, where that has already turned away.
			const reach = (to: "top" | "bottom" | "left" | "right", highlight: number, shape: string) =>
				fill(
					this.#look(highlight).fg,
					corner ? shapeOf(shape.charCodeAt(0), box).path : outsideOf(to, "line", box),
					true,
				);
			if (joins !== undefined) reach(side, joins, "─");
			if (meets !== undefined) reach(upper ? "top" : "bottom", meets, "│");
		}
		return behind;
	}

	#text(text: string, col: number, look: Look, metrics: Metrics): HTMLElement {
		const { wider } = metrics;
		const extra = look.bold ? (look.italic ? wider.both : wider.bold) : look.italic ? wider.italic : 0;
		const spacing = Math.abs(extra) > 0.005 ? `letter-spacing:${-extra}px;` : "";
		const span = document.createElement("span");
		span.style.cssText = `position:absolute;top:0;left:${metrics.x + col * metrics.cell}px;${spacing}${letters(look)}`;
		span.textContent = text;
		return span;
	}

	/** A character of another font, in a box of its own cells: in the middle, and smaller where it is too wide. */
	#alone(char: string, col: number, cells: number, look: Look, scale: number, metrics: Metrics): HTMLElement {
		const span = document.createElement("span");
		const left = metrics.x + col * metrics.cell;
		span.style.cssText = `position:absolute;top:0;left:${left}px;width:${cells * metrics.cell}px;text-align:center;${letters(look)}`;
		if (scale === 1) span.textContent = char;
		else {
			const inner = document.createElement("span");
			// Its own line would move the letters' foot: it has none.
			inner.style.cssText = `font-size:${scale}em;line-height:0`;
			inner.textContent = char;
			span.append(inner);
		}
		return span;
	}

	#icon(icon: Icon, col: number, color: string, metrics: Metrics): SVGElement {
		const { pixel, cell, row, fontSize, baseline } = metrics;
		// Neovim leaves a space after an icon. The icon takes most of both cells; the rest keeps it off the name.
		const size = snapDown(Math.min(1.75 * cell, row - 2 * pixel, (fontSize * ICON_GRID) / 14 + 0.01), pixel);
		const left = this.#edge(col, metrics) - snap(cell / 8, pixel);
		// Level with the middle of the capitals beside it.
		const top = snap(baseline - fontSize * 0.36 - size / 2, pixel);
		const group = document.createElementNS(SVG, "g");
		group.setAttribute("transform", `translate(${left} ${top}) scale(${size / ICON_GRID})`);
		const outline = filled(icon.lines, "none");
		outline.setAttribute("stroke", color);
		outline.setAttribute("stroke-width", String(ICON_STROKE));
		group.append(outline);
		if (icon.solid !== undefined) group.append(filled(icon.solid, color));
		return group;
	}

	/** Underlines and the line through text, drawn here so that they run on evenly over runs and look alike everywhere. */
	#rules(
		line: (color: string, opacity: number, path: string) => void,
		look: Look,
		col: number,
		cells: number,
		metrics: Metrics,
	): void {
		const { pixel, row, baseline, fontSize } = metrics;
		const left = this.#edge(col, metrics);
		const right = this.#edge(col + cells, metrics);
		const thick = Math.max(1, Math.round(fontSize / 14 / pixel)) * pixel;
		if (look.strike) {
			const y = snap(baseline - fontSize * 0.28, pixel);
			line(look.fg, 1, rect(left, y, right, y + thick));
		}
		if (look.underline === undefined) return;
		const lowest = row - thick;
		const y = Math.min(lowest, snap(baseline + fontSize * 0.14, pixel));
		switch (look.underline) {
			case "line":
				line(look.sp, 1, rect(left, y, right, y + thick));
				return;
			case "double": {
				const second = Math.min(lowest, y + 2 * thick);
				line(
					look.sp,
					1,
					rect(left, second - 2 * thick, right, second - thick) + rect(left, second, right, second + thick),
				);
				return;
			}
			case "dotted":
			case "dashed": {
				const step = look.underline === "dotted" ? 2 * thick : snap(metrics.cell / 2, pixel);
				const mark = look.underline === "dotted" ? thick : snapDown(step * 0.65, pixel);
				// Counted from the row's start, not the cell's: the rhythm holds over cells of uneven pixels.
				let path = "";
				for (let x = Math.floor((left - metrics.x) / step + 1e-6) * step + metrics.x; x < right - 1e-6; x += step)
					if (x + mark > left + 1e-6) path += rect(Math.max(x, left), y, Math.min(x + mark, right), y + thick);
				line(look.sp, 1, path);
				return;
			}
			case "curl": {
				// One wave a cell: neighbours meet on the middle line, all with the same slope.
				const high = Math.min(1.5 * thick, (row - baseline) / 3);
				const middle = Math.min(row - high - thick / 2, baseline + fontSize * 0.14 + high);
				const half = (right - left) / cells / 4;
				let path = "";
				for (let i = 0; i < cells * 2; i++) {
					const x = left + i * 2 * half;
					const up = i % 2 === 0 ? -1 : 1;
					const peak = middle + up * high * 2;
					const t = thick / 2;
					path += `M${x} ${middle - t}Q${x + half} ${peak - t} ${x + 2 * half} ${middle - t}V${middle + t}Q${x + half} ${peak + t} ${x} ${middle + t}Z`;
				}
				line(look.sp, 1, path);
			}
		}
	}

	/** How `char` of another alphabet fits its cells, measured once. */
	#fit(char: string, cells: number, metrics: Metrics): Fit {
		const known = this.#fits.get(char);
		if (known !== undefined) return known;
		const pen = this.#pen;
		if (pen === null) return APART;
		if (pen.font !== metrics.font) pen.font = metrics.font;
		const room = cells * metrics.cell;
		const width = pen.measureText(char).width;
		// Text that runs to the left would turn its neighbours around: it stays in its own cell.
		const joins = cells === 1 && Math.abs(width - room) < 0.01 && !/[\u0590-\u08ff\ufb1d-\ufefc]/.test(char);
		const fit: Fit = { joins, scale: width > room * 1.02 ? room / width : 1 };
		this.#fits.set(char, fit);
		return fit;
	}

	#look(id: number): Look {
		const known = this.#looks.get(id);
		if (known !== undefined) return known;
		const look = this.#resolve(this.grid.highlights.get(id));
		this.#looks.set(id, look);
		return look;
	}

	#resolve(highlight: Highlight | undefined): Look {
		const { grid, fallback } = this;
		const paper = grid.bg === undefined ? fallback.bg : hex(grid.bg);
		let fg = highlight?.fg === undefined ? (grid.fg === undefined ? fallback.fg : hex(grid.fg)) : hex(highlight.fg);
		let bg = highlight?.bg === undefined ? paper : hex(highlight.bg);
		if (highlight?.reverse) [fg, bg] = [bg, fg];
		const sp = highlight?.sp === undefined ? fg : hex(highlight.sp);
		return {
			fg,
			bg: bg === paper ? undefined : bg,
			sp,
			bold: highlight?.bold ?? false,
			italic: highlight?.italic ?? false,
			strike: highlight?.strike ?? false,
			underline: highlight?.underline,
		};
	}
}

function sameLetters(a: Look, b: Look): boolean {
	return a === b || (a.fg === b.fg && a.bold === b.bold && a.italic === b.italic);
}

function letters(look: Look): string {
	return `color:${look.fg};${look.bold ? "font-weight:bold;" : ""}${look.italic ? "font-style:italic;" : ""}`;
}

function hex(color: number): string {
	return `#${color.toString(16).padStart(6, "0")}`;
}

function snap(value: number, pixel: number): number {
	return Math.round(value / pixel) * pixel;
}

function snapDown(value: number, pixel: number): number {
	return Math.floor(value / pixel + 1e-6) * pixel;
}

function div(style: string): HTMLElement {
	const element = document.createElement("div");
	element.style.cssText = style;
	return element;
}

function svg(style: string): SVGSVGElement {
	const element = document.createElementNS(SVG, "svg");
	element.style.cssText = style;
	return element;
}

function filled(path: string, color: string): SVGPathElement {
	const element = document.createElementNS(SVG, "path");
	element.setAttribute("d", path);
	element.setAttribute("fill", color);
	return element;
}
