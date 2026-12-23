// Box-drawing (U+2500 to U+257F) and block elements (U+2580 to U+259F) as paths. A font draws them for its own line
// height and leaves gaps at any other. Here every edge is put on a device pixel that depends only on its column and row,
// so neighbours share their edge exactly: lines join, and stay sharp at any pixel ratio.

/** A cell's box, its edges already on device pixels. */
export interface Box {
	readonly left: number;
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	/** The size of a device pixel. */
	readonly pixel: number;
}

/** What a character draws: a path to fill, thinned out for a shade. */
export interface Shape {
	readonly path: string;
	readonly opacity: number;
}

/** Whether this file draws the character `code`. */
export function isDrawn(code: number): boolean {
	return code >= 0x2500 && code <= 0x259f;
}

/** The shape of character `code` in `box`. */
export function shapeOf(code: number, box: Box): Shape {
	if (code >= 0x2591 && code <= 0x2593)
		return { path: rect(box.left, box.top, box.right, box.bottom), opacity: (code - 0x2590) / 4 };
	if (code >= 0x2580) return { path: block(code, box), opacity: 1 };
	return { path: line(code, box), opacity: 1 };
}

type Weight = 0 | 1 | 2 | 3;
const LIGHT = 1;
const HEAVY = 2;
const DOUBLE = 3;

/** Per character from U+2500, its arms to the left, up, right and down: 1 light, 2 heavy, 3 double. */
const ARMS = (() => {
	const table = new Map<number, string>();
	const from = (start: number, arms: string) => {
		for (const [i, each] of arms.split(" ").entries()) table.set(start + i, each);
	};
	from(0x2500, "1010 2020 0101 0202");
	from(0x250c, "0011 0021 0012 0022 1001 2001 1002 2002 0110 0120 0210 0220 1100 2100 1200 2200");
	from(0x251c, "0111 0121 0211 0112 0212 0221 0122 0222 1101 2101 1201 1102 1202 2201 2102 2202");
	from(0x252c, "1011 2011 1021 2021 1012 2012 1022 2022 1110 2110 1120 2120 1210 2210 1220 2220");
	from(0x253c, "1111 2111 1121 2121 1211 1112 1212 2211 1221 2112 1122 2221 2122 2212 1222 2222");
	from(0x2550, "3030 0303 0031 0013 0033 3001 1003 3003 0130 0310 0330 3100 1300 3300");
	from(0x255e, "0131 0313 0333 3101 1303 3303 3031 1013 3033 3130 1310 3330 3131 1313 3333");
	from(0x2574, "1000 0100 0010 0001 2000 0200 0020 0002 1020 0102 2010 0201");
	return table;
})();

/** Dashed lines: how many dashes a cell holds, whether they go down, and their weight. */
const DASHES = new Map<number, readonly [count: number, down: boolean, weight: Weight]>([
	[0x2504, [3, false, LIGHT]],
	[0x2505, [3, false, HEAVY]],
	[0x2506, [3, true, LIGHT]],
	[0x2507, [3, true, HEAVY]],
	[0x2508, [4, false, LIGHT]],
	[0x2509, [4, false, HEAVY]],
	[0x250a, [4, true, LIGHT]],
	[0x250b, [4, true, HEAVY]],
	[0x254c, [2, false, LIGHT]],
	[0x254d, [2, false, HEAVY]],
	[0x254e, [2, true, LIGHT]],
	[0x254f, [2, true, HEAVY]],
]);

/** A band across the middle of a cell: `[start, end]`, one CSS pixel thick for a light line and two for a heavy one. */
function band(start: number, end: number, weight: Weight, pixel: number): readonly [number, number] {
	const light = Math.max(1, Math.round(1 / pixel)) * pixel;
	// The light line comes first: a heavy one is put around it, so the two stay on one axis.
	const at = start + Math.floor((end - start - light) / 2 / pixel + 1e-6) * pixel;
	if (weight !== HEAVY) return [at, at + light];
	const extra = Math.max(1, Math.round(light / pixel)) * pixel;
	const before = Math.floor(extra / pixel / 2) * pixel;
	return [at - before, at - before + light + extra];
}

function line(code: number, box: Box): string {
	const { left, top, right, bottom, pixel } = box;
	const dash = DASHES.get(code);
	if (dash !== undefined) return dashes(...dash, box);
	if (code >= 0x256d && code <= 0x2570) return arc(code, box);
	if (code >= 0x2571 && code <= 0x2573) {
		const half = Math.max(1, Math.round(1 / pixel)) * pixel * 0.55;
		// Corner to corner, so diagonals of neighbouring cells go on in each other.
		const rising = `M${left} ${bottom - half}L${right - half} ${top}H${right}V${top + half}L${left + half} ${bottom}H${left}Z`;
		const falling = `M${left} ${top}H${left + half}L${right} ${bottom - half}V${bottom}H${right - half}L${left} ${top + half}Z`;
		return code === 0x2571 ? rising : code === 0x2572 ? falling : rising + falling;
	}
	const [l, u, r, d] = [...(ARMS.get(code) ?? "0000")].map(Number) as [Weight, Weight, Weight, Weight];
	if (Math.max(l, u, r, d) === DOUBLE) return double(l, u, r, d, box);
	// Each arm runs from its edge over the whole crossing line, or over the middle where nothing crosses.
	const across = band(left, right, Math.max(u, d, LIGHT) as Weight, pixel);
	const down = band(top, bottom, Math.max(l, r, LIGHT) as Weight, pixel);
	let path = "";
	if (l > 0 && l !== r) {
		const [y0, y1] = band(top, bottom, l, pixel);
		path += rect(left, y0, across[1], y1);
	}
	if (r > 0) {
		const [y0, y1] = band(top, bottom, r, pixel);
		path += rect(l === r ? left : across[0], y0, right, y1);
	}
	if (u > 0 && u !== d) {
		const [x0, x1] = band(left, right, u, pixel);
		path += rect(x0, top, x1, down[1]);
	}
	if (d > 0) {
		const [x0, x1] = band(left, right, d, pixel);
		path += rect(x0, u === d ? top : down[0], x1, bottom);
	}
	return path;
}

/** The outer part of a frame's cell, from the middle of its line: `first` its upper or left half, `second` the other. */
export function outsideOf(
	part: "top" | "bottom" | "left" | "right",
	half: "first" | "second" | "line",
	box: Box,
): string {
	const [x0, x1] = band(box.left, box.right, LIGHT, box.pixel);
	const [y0, y1] = band(box.top, box.bottom, LIGHT, box.pixel);
	const flat = part === "top" || part === "bottom";
	const [left, right] = part === "left" ? [box.left, x0] : part === "right" ? [x1, box.right] : [box.left, box.right];
	const [top, bottom] = part === "top" ? [box.top, y0] : part === "bottom" ? [y1, box.bottom] : [box.top, box.bottom];
	if (half === "line") return flat ? rect(x0, top, x1, bottom) : rect(left, y0, right, y1);
	if (flat) return half === "first" ? rect(left, top, x0, bottom) : rect(x0, top, right, bottom);
	return half === "first" ? rect(left, top, right, y0) : rect(left, y0, right, bottom);
}

/** The part of a cell inside a frame, up to the middle of the frame's line, which hides the edge. */
export function insideOf(part: "top" | "bottom" | "left" | "right" | "corner", code: number, box: Box): string {
	const [x0, x1] = band(box.left, box.right, LIGHT, box.pixel);
	const [y0, y1] = band(box.top, box.bottom, LIGHT, box.pixel);
	if (part === "top") return rect(box.left, y0, box.right, box.bottom);
	if (part === "bottom") return rect(box.left, box.top, box.right, y1);
	if (part === "left") return rect(x0, box.top, box.right, box.bottom);
	if (part === "right") return rect(box.left, box.top, x1, box.bottom);
	const toRight = "╭╰┌└".includes(String.fromCharCode(code));
	const toBottom = code === 0x256d || code === 0x256e || code === 0x250c || code === 0x2510;
	const [x, edgeX, sx] = toRight ? [(x0 + x1) / 2, box.right, 1] : [(x0 + x1) / 2, box.left, -1];
	const [y, edgeY, sy] = toBottom ? [(y0 + y1) / 2, box.bottom, 1] : [(y0 + y1) / 2, box.top, -1];
	const round = code >= 0x256d ? Math.min(Math.abs(edgeX - x), Math.abs(edgeY - y)) : 0;
	return `M${edgeX} ${y}H${x + sx * round}A${round} ${round} 0 0 ${sx === sy ? 0 : 1} ${x} ${y + sy * round}V${edgeY}H${edgeX}Z`;
}

function dashes(count: number, down: boolean, weight: Weight, box: Box): string {
	const { pixel } = box;
	const [start, end] = down ? [box.top, box.bottom] : [box.left, box.right];
	const [a, b] = down ? band(box.left, box.right, weight, pixel) : band(box.top, box.bottom, weight, pixel);
	const step = (end - start) / count;
	const gap = Math.max(1, Math.round((step * 0.4) / pixel)) * pixel;
	let path = "";
	for (let i = 0; i < count; i++) {
		// Half a gap at either end, so the rhythm goes on in the next cell.
		const from = start + Math.round((i * step + gap / 2) / pixel) * pixel;
		const to = Math.max(from + pixel, start + Math.round(((i + 1) * step - gap / 2) / pixel) * pixel);
		path += down ? rect(a, from, b, to) : rect(from, a, to, b);
	}
	return path;
}

/** ╭ ╮ ╯ ╰: a quarter circle as large as the narrower half of the cell allows, and straight on to both edges. */
function arc(code: number, box: Box): string {
	const [x0, x1] = band(box.left, box.right, LIGHT, box.pixel);
	const [y0, y1] = band(box.top, box.bottom, LIGHT, box.pixel);
	const toRight = code === 0x256d || code === 0x2570;
	const toBottom = code === 0x256d || code === 0x256e;
	const thick = x1 - x0;
	const inner = Math.min(toRight ? box.right - x1 : x0 - box.left, toBottom ? box.bottom - y1 : y0 - box.top);
	// Mirrored from ╭: the sides of the line away from the corner's inside, and the way to the open edges.
	const [outX, inX, edgeX, sx] = toRight ? [x0, x1, box.right, 1] : [x1, x0, box.left, -1];
	const [outY, inY, edgeY, sy] = toBottom ? [y0, y1, box.bottom, 1] : [y1, y0, box.top, -1];
	const cx = inX + sx * inner;
	const cy = inY + sy * inner;
	const outer = inner + thick;
	const [there, back] = sx === sy ? [0, 1] : [1, 0];
	return (
		`M${edgeX} ${outY}H${cx}A${outer} ${outer} 0 0 ${there} ${outX} ${cy}V${edgeY}H${inX}V${cy}` +
		`A${inner} ${inner} 0 0 ${back} ${cx} ${inY}H${edgeX}Z`
	);
}

/**
 * Double lines, alone or with light ones. The crossing is a square of three by three tiles, as wide as two lines and the
 * space between them. The space runs in from each double arm; what touches it is wall.
 */
function double(l: Weight, u: Weight, r: Weight, d: Weight, box: Box): string {
	const [x1, x2] = band(box.left, box.right, LIGHT, box.pixel);
	const [y1, y2] = band(box.top, box.bottom, LIGHT, box.pixel);
	const thick = x2 - x1;
	const xs = [box.left, x1 - thick, x1, x2, x2 + thick, box.right] as const;
	const ys = [box.top, y1 - thick, y1, y2, y2 + thick, box.bottom] as const;
	const arms = [l, u, r, d];
	const singles = arms.filter((arm) => arm === LIGHT).length;
	const through = (l === DOUBLE && r === DOUBLE) || (u === DOUBLE && d === DOUBLE);
	const open = new Set<string>();
	if (singles === 0 || (through && singles === 1)) open.add("1,1");
	for (const [i, tile] of ["0,1", "1,0", "2,1", "1,2"].entries()) if (arms[i] === DOUBLE) open.add(tile);
	let path = "";
	for (let x = 0; x < 3; x++)
		for (let y = 0; y < 3; y++) {
			if (open.has(`${x},${y}`)) continue;
			const wall = [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => open.has(`${x + dx},${y + dy}`)));
			if (wall) path += rect(xs[x + 1] as number, ys[y + 1] as number, xs[x + 2] as number, ys[y + 2] as number);
		}
	const horizontal = (weight: Weight, from: number, to: number) => {
		if (weight === LIGHT) path += rect(from, ys[2], to, ys[3]);
		if (weight === DOUBLE) path += rect(from, ys[1], to, ys[2]) + rect(from, ys[3], to, ys[4]);
	};
	const vertical = (weight: Weight, from: number, to: number) => {
		if (weight === LIGHT) path += rect(xs[2], from, xs[3], to);
		if (weight === DOUBLE) path += rect(xs[1], from, xs[2], to) + rect(xs[3], from, xs[4], to);
	};
	horizontal(l, xs[0], xs[1]);
	horizontal(r, xs[4], xs[5]);
	vertical(u, ys[0], ys[1]);
	vertical(d, ys[4], ys[5]);
	return path;
}

/** The quarters of U+2596 to U+259F: top left 1, top right 2, bottom left 4, bottom right 8. */
const QUARTERS = [4, 8, 1, 13, 9, 7, 11, 2, 6, 14];

function block(code: number, box: Box): string {
	const { left, top, right, bottom, pixel } = box;
	const x = (part: number) => left + Math.round(((right - left) * part) / pixel) * pixel;
	const y = (part: number) => top + Math.round(((bottom - top) * part) / pixel) * pixel;
	if (code === 0x2580) return rect(left, top, right, y(1 / 2));
	if (code <= 0x2588) return rect(left, y(1 - (code - 0x2580) / 8), right, bottom);
	if (code <= 0x258f) return rect(left, top, Math.max(left + pixel, x((0x2590 - code) / 8)), bottom);
	if (code === 0x2590) return rect(x(1 / 2), top, right, bottom);
	if (code === 0x2594) return rect(left, top, right, y(1 / 8));
	if (code === 0x2595) return rect(Math.min(right - pixel, x(7 / 8)), top, right, bottom);
	const quarters = QUARTERS[code - 0x2596] ?? 0;
	let path = "";
	if (quarters & 1) path += rect(left, top, x(1 / 2), y(1 / 2));
	if (quarters & 2) path += rect(x(1 / 2), top, right, y(1 / 2));
	if (quarters & 4) path += rect(left, y(1 / 2), x(1 / 2), bottom);
	if (quarters & 8) path += rect(x(1 / 2), y(1 / 2), right, bottom);
	return path;
}

export function rect(left: number, top: number, right: number, bottom: number): string {
	return `M${left} ${top}H${right}V${bottom}H${left}Z`;
}
