// Where the Quote pill stands for a selection made with a finger. The phone draws its own things around such a
// selection, over the page and out of its reach: a menu (Copy, Look Up, ...) right above it, or below it where there is
// no room above, and a handle at each end, hanging below its line. So the pill stands below the selection, clear of the
// handles, and further down where the menu may be there too.
//
// Plain functions of boxes in the page's own (client) pixels: `web.tsx` measures them.

/** A box on the page. */
export type Box = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

/** What the pill is placed by. */
export type TouchScene = {
	/** The selection's boxes in the page's order: a line, or a part of one, each. */
	readonly lines: readonly Box[];
	/** The part a person sees of what the selection lies in: a transcript above its message box, a Changes pane. */
	readonly visible: Box;
	/** What the pill must not cover there: the buttons of the row over the message box, a notice. */
	readonly controls: readonly Box[];
	/** What it covers only to stand below the selection at all: the button to the transcript's end. */
	readonly spare: readonly Box[];
	/** How far the page is zoomed in: the phone draws its menu and handles as large as ever, the page's pixels grow. */
	readonly zoom: number;
};

/** The pill's place: its centre's x, its top, whether it stands below the selection, and right under its last line. */
export type TouchPlace = {
	readonly x: number;
	readonly top: number;
	readonly below: boolean;
	/** Its arrow has something to point at. */
	readonly points: boolean;
};

/** The pill's height for a finger (`selection-quote.module.css`), and half the widest it gets with either language. */
export const TOUCH_PILL = 44;
const HALF = 64;
/** The least space between the pill and what it stands clear of. */
const AIR = 8;
/** How far a handle, with the room a finger takes on it, reaches below its line, above it, and to its sides. */
const HANDLE = 28;
const HANDLE_ABOVE = 14;
const HANDLE_SIDE = 24;
/** The room the phone's menu takes above the selection with its gap, and below it (past the handles there). */
const MENU_ABOVE = 72;
const MENU_BELOW = 88;
/** The step of the search along a line for a free place. */
const STEP = 8;

/**
 * The pill's place, or `undefined` where nothing of the selection shows: below it at its end; closer below it, beside
 * the handles and the controls, where the message box is near; above the phone's menu where there is no room below at
 * all; and for a selection that fills the view, over it at the bottom, never on its last line.
 */
export function touchPlace({ lines, visible, controls, spare, zoom }: TouchScene): TouchPlace | undefined {
	const seen = lines.filter((line) => line.bottom > visible.top && line.top < visible.bottom);
	const first = lines[0];
	const last = lines.at(-1);
	if (first === undefined || last === undefined || seen.length === 0) return undefined;
	// The phone's own sizes in the page's pixels.
	const own = (size: number) => size / zoom;
	const top = Math.max(visible.top, Math.min(...seen.map((line) => line.top)));
	const bottom = Math.min(visible.bottom, Math.max(...seen.map((line) => line.bottom)));
	const handles = [
		seen.includes(first) ? handle(first.left, first, own) : undefined,
		seen.includes(last) ? handle(last.right, last, own) : undefined,
	].filter((box) => box !== undefined);
	const end = Math.min(Math.max(last.right, visible.left), visible.right);

	// Below. The phone's menu may be there as well where it has no room above.
	const crowded = top - own(MENU_ABOVE) < visible.top;
	const nearest = bottom + (crowded ? own(MENU_BELOW) : 0) + AIR;
	const clear = crowded ? nearest : bottom + own(HANDLE) + AIR;
	const floor = visible.bottom - AIR / 2;
	const over = (boxes: readonly Box[]) => Math.min(floor, ...boxes.map((box) => box.top - AIR)) - TOUCH_PILL;
	for (const kept of [[...controls, ...spare], controls])
		for (const at of [clear, floor - TOUCH_PILL, over(kept)]) {
			if (at < nearest || at > clear || at + TOUCH_PILL > floor) continue;
			const x = freeX(at, end, visible, [...handles, ...kept]);
			if (x === undefined) continue;
			return { x, top: at, below: true, points: x >= last.left - AIR && x <= last.right + AIR };
		}

	// Above the phone's menu, which is above the selection then.
	const above = top - own(MENU_ABOVE) - AIR - TOUCH_PILL;
	if (above >= visible.top + AIR / 2) {
		const x = freeX(above, end, visible, controls);
		if (x !== undefined) return { x, top: above, below: false, points: false };
	}

	// The selection fills the view: over its text at the bottom, above its last line where that shows there.
	let dock = over([...controls, ...spare]);
	if (last.bottom > dock - AIR && last.top < dock + TOUCH_PILL + AIR) dock = last.top - AIR - TOUCH_PILL;
	const x = (visible.left + visible.right) / 2;
	return { x, top: Math.max(dock, visible.top + AIR / 2), below: false, points: false };
}

/** The room left free at the view's right end, where a part's own scroll bar may be. */
const EDGE = 36;
/** Half the widest pill that tells how many lines it quotes. */
const LINES_HALF = 80;

/**
 * The pill's place for whole lines picked by a tap, about which the phone draws nothing: at their right end, so the
 * starts of the lines around stay free to tap; right below them, else right above, else over them at the bottom.
 */
export function pickPlace({
	first,
	last,
	visible,
}: {
	readonly first: Box;
	readonly last: Box;
	readonly visible: Box;
}): Omit<TouchPlace, "points"> | undefined {
	if (last.bottom <= visible.top || first.top >= visible.bottom) return undefined;
	const x = Math.max(visible.right - EDGE - LINES_HALF, (visible.left + visible.right) / 2);
	const floor = visible.bottom - AIR / 2 - TOUCH_PILL;
	if (last.bottom + AIR <= floor) return { x, top: last.bottom + AIR, below: true };
	const above = first.top - AIR - TOUCH_PILL;
	return { x, top: above >= visible.top ? above : floor, below: false };
}

/** The space between the card and what it stands under or over. */
const CARD_AIR = 10;

/**
 * The top of the card, `height` tall, for a finger: under the words, which end at `under`, or higher so that it ends in
 * the `visible` part of what they lie in; at that part's foot with no words. Where that part is lower than the card, as
 * on a phone on its side or over a long draft, the card goes over the message box, and its foot with the field and the
 * buttons stays above `floor`, the page's lower edge or the keyboard.
 */
export function cardTop({
	under,
	visible,
	floor,
	height,
}: {
	readonly under: number | undefined;
	readonly visible: Box;
	readonly floor: number;
	readonly height: number;
}): number {
	const highest = visible.top + CARD_AIR;
	const lowest = visible.bottom - height - CARD_AIR;
	if (lowest < highest) return Math.min(highest, floor - height);
	return under === undefined ? lowest : Math.min(Math.max(under + CARD_AIR, highest), lowest);
}

/** The box a handle at `x` of `line` takes, on either phone: a knob over or under the line, a drop hanging below it. */
function handle(x: number, line: Box, own: (size: number) => number): Box {
	return {
		left: x - own(HANDLE_SIDE),
		right: x + own(HANDLE_SIDE),
		top: line.top - own(HANDLE_ABOVE),
		bottom: line.bottom + own(HANDLE),
	};
}

/** The centre nearest to `x` at which the pill, its top at `top`, meets none of `taken`; `undefined`: there is none. */
function freeX(top: number, x: number, visible: Box, taken: readonly Box[]): number | undefined {
	const middle = (visible.left + visible.right) / 2;
	// Zoomed in far, less than the pill's width shows: in the middle then.
	const from = Math.min(visible.left + HALF, middle);
	const to = Math.max(visible.right - HALF, middle);
	const start = Math.min(Math.max(x, from), to);
	const free = (at: number) =>
		!taken.some(
			(box) => at - HALF < box.right && at + HALF > box.left && top < box.bottom && top + TOUCH_PILL > box.top,
		);
	for (let off = 0; off <= to - from; off += STEP) {
		if (start - off >= from && free(start - off)) return start - off;
		if (start + off <= to && free(start + off)) return start + off;
	}
	return undefined;
}
