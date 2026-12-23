// The screen as Neovim describes it (ext_linegrid, one grid): letters, highlights, cursor and modes. Plain data. A row
// is an object that keeps its identity when it scrolls, so what is drawn for it can move along instead of being redrawn.

export type Underline = "line" | "double" | "curl" | "dotted" | "dashed";

export interface Highlight {
	readonly fg?: number;
	readonly bg?: number;
	readonly sp?: number;
	readonly bold: boolean;
	readonly italic: boolean;
	readonly strike: boolean;
	readonly reverse: boolean;
	readonly underline?: Underline;
	/** 0 to 100. Neovim has mixed the colours itself; only a cursor of 100 matters here: it is hidden. */
	readonly blend: number;
}

export class Row {
	/** One text a cell; the cell after a wide character is empty. */
	chars: string[];
	/** The highlight of each cell. */
	hls: number[];
	/** Drawn as it is now. */
	drawn = false;
	constructor(cols: number) {
		this.chars = new Array(cols).fill(" ");
		this.hls = new Array(cols).fill(0);
	}
	clear(): void {
		this.chars.fill(" ");
		this.hls.fill(0);
		this.drawn = false;
	}
}

export interface Mode {
	readonly name: string;
	readonly shape: "block" | "vertical" | "horizontal";
	/** How much of the cell a bar or an underline takes, in percent. */
	readonly percent: number;
	readonly highlight: number;
}

const PLAIN: Mode = { name: "normal", shape: "block", percent: 100, highlight: 0 };

type Args = readonly unknown[];

export class Grid {
	cols = 0;
	rows: Row[] = [];
	readonly highlights = new Map<number, Highlight>();
	/** Neovim's own default colours; undefined while its colour scheme names none. */
	fg: number | undefined;
	bg: number | undefined;
	sp: number | undefined;
	cursor = { row: 0, col: 0 };
	mode = PLAIN;
	#modes: Mode[] = [];
	#modeAt = -1;
	busy = false;
	mouse = false;
	/** Neovim wants to hear of the mouse merely moving. */
	mouseMoves = false;
	/** All is there up to the last flush: a picture may be drawn. */
	flushed = false;
	/** Rows were drawn anew since the last clear: what is shown is more than an empty screen. */
	filled = false;
	/** Colours changed: every row has to be drawn again. */
	restyled = false;

	/** Takes one `redraw` notification; whether a picture is complete with it. */
	redraw(batch: Args): boolean {
		let complete = false;
		for (const event of batch) {
			if (!Array.isArray(event)) continue;
			for (let i = 1; i < event.length; i++) this.#event(event[0], event[i] as Args);
			this.flushed = event[0] === "flush";
			complete ||= this.flushed;
		}
		return complete;
	}

	#event(name: unknown, a: Args): void {
		switch (name) {
			case "grid_line":
				this.#line(a[1] as number, a[2] as number, a[3] as Args[]);
				return;
			case "grid_cursor_goto":
				this.cursor = { row: a[1] as number, col: a[2] as number };
				return;
			case "grid_scroll":
				this.#scroll(...(a.slice(1) as [number, number, number, number, number]));
				return;
			case "grid_resize":
				this.#resize(a[1] as number, a[2] as number);
				return;
			case "grid_clear":
				for (const row of this.rows) row.clear();
				this.filled = false;
				return;
			case "hl_attr_define":
				this.#define(a[0] as number, a[1] as Record<string, unknown>);
				return;
			case "default_colors_set": {
				const [fg, bg, sp] = a.map((each) => (typeof each === "number" && each >= 0 ? each : undefined));
				if (fg === this.fg && bg === this.bg && sp === this.sp) return;
				this.fg = fg;
				this.bg = bg;
				this.sp = sp;
				this.restyled = true;
				return;
			}
			case "mode_info_set":
				this.#modes = (a[1] as Record<string, unknown>[]).map(mode);
				// New colours come without a change of mode: the one it is in has them at once.
				this.mode = this.#modes[this.#modeAt] ?? this.mode;
				return;
			case "mode_change":
				this.#modeAt = a[1] as number;
				this.mode = this.#modes[this.#modeAt] ?? { ...PLAIN, name: String(a[0]) };
				return;
			case "busy_start":
				this.busy = true;
				return;
			case "busy_stop":
				this.busy = false;
				return;
			case "mouse_on":
				this.mouse = true;
				return;
			case "mouse_off":
				this.mouse = false;
				return;
			case "option_set":
				if (a[0] === "mousemoveevent") this.mouseMoves = a[1] === true;
				return;
			// Events of a newer Neovim, and those that say nothing to a page, are left out.
		}
	}

	#line(at: number, start: number, cells: readonly Args[]): void {
		const row = this.rows[at];
		if (row === undefined) return;
		let col = start;
		let highlight = 0;
		for (const cell of cells) {
			// The highlight holds for the cells after it, also when its own cell is repeated 0 times.
			if (cell[1] !== undefined && cell[1] !== null) highlight = cell[1] as number;
			const repeat = (cell[2] as number | undefined) ?? 1;
			for (let i = 0; i < repeat && col < this.cols; i++, col++) {
				row.chars[col] = cell[0] as string;
				row.hls[col] = highlight;
			}
		}
		row.drawn = false;
		this.filled = true;
	}

	/** Moves what is in a region up by `by` rows (down when it is negative). Neovim fills the rows left over itself. */
	#scroll(top: number, bottom: number, left: number, right: number, by: number): void {
		const { rows } = this;
		const height = bottom - top;
		if (by === 0 || Math.abs(by) >= height) return;
		if (left === 0 && right === this.cols) {
			const region = rows.slice(top, bottom);
			const turned = [...region.slice(by), ...region.slice(0, by)];
			const fresh = by > 0 ? turned.slice(height - by) : turned.slice(0, -by);
			for (const row of fresh) row.drawn = false;
			rows.splice(top, height, ...turned);
			return;
		}
		const [from, to, step] = by > 0 ? [top, bottom - by, 1] : [bottom - 1, top - by - 1, -1];
		for (let at = from; at !== to; at += step) {
			const into = rows[at] as Row;
			const source = rows[at + by] as Row;
			for (let col = left; col < right; col++) {
				into.chars[col] = source.chars[col] as string;
				into.hls[col] = source.hls[col] as number;
			}
			into.drawn = false;
		}
	}

	#resize(cols: number, rows: number): void {
		if (cols !== this.cols) {
			for (const row of this.rows) {
				const keep = Math.min(cols, row.chars.length);
				row.chars = [...row.chars.slice(0, keep), ...new Array(cols - keep).fill(" ")];
				row.hls = [...row.hls.slice(0, keep), ...new Array(cols - keep).fill(0)];
				row.drawn = false;
			}
			this.cols = cols;
		}
		while (this.rows.length < rows) this.rows.push(new Row(cols));
		this.rows.length = rows;
	}

	#define(id: number, rgb: Record<string, unknown>): void {
		const next = highlight(rgb);
		const last = this.highlights.get(id);
		// Neovim starts its numbers over after a new colour scheme: rows drawn with the old meaning are stale.
		if (last !== undefined && JSON.stringify(last) !== JSON.stringify(next)) this.restyled = true;
		this.highlights.set(id, next);
	}
}

function highlight(rgb: Record<string, unknown>): Highlight {
	const underline: Underline | undefined = rgb.undercurl
		? "curl"
		: rgb.underdouble
			? "double"
			: rgb.underdotted
				? "dotted"
				: rgb.underdashed
					? "dashed"
					: rgb.underline
						? "line"
						: undefined;
	const color = (name: string, key: string) => {
		const value = rgb[name];
		return typeof value === "number" && value >= 0 ? { [key]: value } : {};
	};
	return {
		...color("foreground", "fg"),
		...color("background", "bg"),
		...color("special", "sp"),
		bold: rgb.bold === true,
		italic: rgb.italic === true,
		strike: rgb.strikethrough === true,
		reverse: rgb.reverse === true,
		...(underline === undefined ? {} : { underline }),
		blend: typeof rgb.blend === "number" ? rgb.blend : 0,
	};
}

function mode(info: Record<string, unknown>): Mode {
	const shape = info.cursor_shape;
	return {
		name: String(info.name ?? ""),
		shape: shape === "vertical" || shape === "horizontal" ? shape : "block",
		percent: typeof info.cell_percentage === "number" && info.cell_percentage > 0 ? info.cell_percentage : 100,
		highlight: typeof info.attr_id === "number" ? info.attr_id : 0,
	};
}
