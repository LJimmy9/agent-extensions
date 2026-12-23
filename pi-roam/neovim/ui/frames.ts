// The frames of floating windows, read off the grid: Neovim sends one flat picture and gives a border's cells the colour
// of what the window holds, on both sides of the line. Here is told which edge of a frame a cell is, and what colour
// lies outside it, so that a window's surface can end at its line.

import type { Row } from "./grid.ts";

export type Part = "top" | "bottom" | "left" | "right" | "corner";
type Color = string | undefined;

export const LEFT_CORNERS = "╭╰┌└";
const RIGHT_CORNERS = "╮╯┐┘";
const TOP_CORNERS = "╭╮┌┐";
const BOTTOM_CORNERS = "╰╯└┘";
const SIDES = "│┃├┤┊┆║";
const FLAT = "─━├┤┬┴┼";
const UPRIGHT = "│┃├┤┬┴┼";

const among = (set: string, char: string | undefined) => char !== undefined && char !== "" && set.includes(char);
const isCorner = (char: string | undefined) => among(LEFT_CORNERS, char) || among(RIGHT_CORNERS, char);

/** What a cell of a frame has outside its line. */
export interface Outside {
	readonly part: Part;
	/** The colour there: of its upper and lower half beside a side or a corner, of its left and right half above or below an edge. */
	readonly first: Color;
	readonly second: Color;
	/** The highlight of a line that ends at this one from outside, to be drawn up to it. */
	readonly joins: number | undefined;
	/** For a corner, which has two lines: the same above or below it. `joins` is then the one beside it. */
	readonly meets?: number | undefined;
}

/** Good for one picture: make a new one after every change. */
export class Frames {
	#parts = new Map<number, (Part | undefined)[]>();

	readonly rows: readonly Row[];
	readonly cols: number;
	/** The background of a highlight; undefined for the pane's own. */
	readonly colorOf: (highlight: number) => Color;

	constructor(rows: readonly Row[], cols: number, colorOf: (highlight: number) => Color) {
		this.rows = rows;
		this.cols = cols;
		this.colorOf = colorOf;
	}

	/** Whether a row holds any piece of a frame. */
	static touches(row: Row): boolean {
		return row.chars.some((char) => char !== " " && (isCorner(char) || among(SIDES, char)));
	}

	#char(at: number, col: number): string | undefined {
		return this.rows[at]?.chars[col];
	}

	#color(at: number, col: number): Color {
		const highlight = this.rows[at]?.hls[col];
		return highlight === undefined ? undefined : this.colorOf(highlight);
	}

	/** Which part of a frame each cell of a row is. */
	parts(at: number): readonly (Part | undefined)[] {
		const known = this.#parts.get(at);
		if (known !== undefined) return known;
		const parts: (Part | undefined)[] = new Array(this.cols).fill(undefined);
		this.#parts.set(at, parts);
		const chars = this.rows[at]?.chars ?? [];
		for (let col = 0; col < this.cols; col++) {
			const char = chars[col];
			if (char === " ") continue;
			if (isCorner(char)) {
				parts[col] = "corner";
				// The edge runs from its corner, titles in it included, until another window covers it.
				const step = among(LEFT_CORNERS, char) ? 1 : -1;
				const part = among(TOP_CORNERS, char) ? "top" : "bottom";
				const own = this.#color(at, col);
				for (let next = col + step; next >= 0 && next < this.cols; next += step) {
					const there = chars[next];
					if (isCorner(there) || among(SIDES, there) || this.#color(at, next) !== own) break;
					parts[next] = part;
				}
			} else if (among(SIDES, char)) parts[col] = this.#side(at, col, -1) ?? this.#side(at, col, 1);
		}
		return parts;
	}

	/** Which side a line is, told by the corner it comes from. */
	#side(at: number, col: number, step: number): Part | undefined {
		const own = this.#color(at, col);
		for (let next = at + step; next >= 0 && next < this.rows.length; next += step) {
			const char = this.#char(next, col);
			if (this.#color(next, col) !== own) return undefined;
			if (among(step < 0 ? TOP_CORNERS : BOTTOM_CORNERS, char)) return among(LEFT_CORNERS, char) ? "left" : "right";
			if (!among(SIDES, char)) return undefined;
		}
		return undefined;
	}

	/** By column, for the cells of a row that are part of a frame. */
	outside(at: number): Map<number, Outside> {
		const found = new Map<number, Outside>();
		const parts = this.parts(at);
		for (let col = 0; col < this.cols; col++) {
			const part = parts[col];
			if (part === undefined) continue;
			if (part === "left" || part === "right") {
				found.set(col, { part, ...this.#beside(at, col, part === "left" ? -1 : 1) });
				continue;
			}
			let end = col + 1;
			if (part !== "corner" || among(LEFT_CORNERS, this.#char(at, col))) {
				while (end < this.cols && (parts[end] === "top" || parts[end] === "bottom")) end++;
				if (parts[end] === "corner" && among(RIGHT_CORNERS, this.#char(at, end))) end++;
			}
			this.#edge(at, col, end, found);
			col = end - 1;
		}
		return found;
	}

	/** The colours of the half of a cell that faces a frame from beside it, and a line that reaches it there. */
	#beside(at: number, col: number, step: number): Omit<Outside, "part"> {
		const next = col + step;
		const char = this.#char(at, next);
		const part = this.parts(at)[next];
		const own = this.#color(at, next);
		const joins =
			among(FLAT, char) || among(step < 0 ? LEFT_CORNERS : RIGHT_CORNERS, char)
				? this.rows[at]?.hls[next]
				: undefined;
		const facing = step < 0 ? "right" : "left";
		if (part === facing || (part === "corner" && joins === undefined))
			return { first: undefined, second: undefined, joins };
		const top = part === "top" || (part === "corner" && among(TOP_CORNERS, char));
		const bottom = part === "bottom" || (part === "corner" && !top);
		return { first: top ? undefined : own, second: bottom ? undefined : own, joins };
	}

	/** An edge from column `from` to `end`, its corners included. */
	#edge(at: number, from: number, end: number, found: Map<number, Outside>): void {
		const chars = this.rows[at]?.chars ?? [];
		const parts = this.parts(at);
		const upper = parts[from] === "corner" ? among(TOP_CORNERS, chars[from]) : parts[from] === "top";
		const half = upper ? "first" : "second";
		const ends = [
			from > 0 ? this.#beside(at, from, -1)[half] : null,
			end < this.cols ? this.#beside(at, end - 1, 1)[half] : null,
		];
		const [left, right] = [ends[0] === null ? ends[1] : ends[0], ends[1] === null ? ends[0] : ends[1]];
		// Two colours at its ends: what the row beyond tells below, or else the pane's own.
		const plain = left === right ? (left ?? undefined) : undefined;
		// Edges of windows underneath reach its ends: their colour is only behind it where they go on.
		let covered = parts[from - 1] !== undefined || parts[end] !== undefined;
		const beyond = upper ? at - 1 : at + 1;
		const next = this.rows[beyond];
		const around = next === undefined ? [] : this.parts(beyond);
		for (let col = end, open = true; open && col < this.cols && !covered; col++) {
			const part = around[col];
			open = part === undefined;
			covered = part === "right" || (part === "corner" && among(RIGHT_CORNERS, next?.chars[col]));
		}
		for (let col = from - 1, open = true; open && col >= 0 && !covered; col--) {
			const part = around[col];
			open = part === undefined;
			covered = part === "left" || (part === "corner" && among(LEFT_CORNERS, next?.chars[col]));
		}
		let within: Color | null = null;
		for (let col = 0; col < end; col++) {
			const char = next?.chars[col];
			const part = around[col];
			const own = this.#color(beyond, col);
			const opens = part === "left" || (part === "corner" && among(LEFT_CORNERS, char));
			const closes = part === "right" || (part === "corner" && !opens);
			// Lines of the row beyond that come up to this edge.
			const reaches =
				among(SIDES, char) || among(UPRIGHT, char) || among(upper ? TOP_CORNERS : BOTTOM_CORNERS, char);
			// A window underneath goes on behind this edge, unless it ends in that row.
			const ending = part === (upper ? "bottom" : "top") || (part === "corner" && !reaches);
			const before = within;
			if (ending) within = null;
			else if (opens) within = own;
			else if (closes) within = null;
			if (col < from) continue;
			let first: Color = plain;
			let second: Color = plain;
			if (left !== right && !ending && part === undefined && (own === left || own === right)) first = second = own;
			if (covered && !ending && (before === null || closes) && plain !== undefined)
				first = second = part === undefined ? own : undefined;
			if (opens && !ending) second = own;
			else if (closes && !ending) first = own;
			else if (before !== null && !ending) first = second = before;
			if (parts[col] === "corner") {
				const beside = this.#beside(at, col, col === from ? -1 : 1);
				const flat =
					beside.joins === undefined &&
					first === second &&
					(before !== null || col === (col === from ? 0 : this.cols - 1));
				found.set(col, {
					part: "corner",
					first: flat ? first : beside.first,
					second: flat ? first : beside.second,
					joins: beside.joins,
					meets: reaches && !ending ? next?.hls[col] : undefined,
				});
				continue;
			}
			found.set(col, {
				part: upper ? "top" : "bottom",
				first,
				second,
				joins: reaches ? next?.hls[col] : undefined,
			});
		}
	}
}
