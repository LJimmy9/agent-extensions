// The pill's place for a selection made with a finger, at a phone's size: the transcript from 88 to 620, the row over
// the message box with a control at each side.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Box, cardTop, pickPlace, TOUCH_PILL, type TouchPlace, touchPlace } from "../touch-place.ts";

const visible: Box = { left: 0, top: 88, right: 390, bottom: 620 };
const controls: Box[] = [
	{ left: 12, top: 588, right: 97, bottom: 612 },
	{ left: 325, top: 588, right: 378, bottom: 612 },
];
const line = (top: number, left = 24, right = 360): Box => ({ left, top, right, bottom: top + 20 });
const lines = (from: number, to: number): Box[] =>
	Array.from({ length: Math.floor((to - from) / 24) + 1 }, (_, index) => line(from + index * 24));
const place = (selected: Box[], more: Partial<Parameters<typeof touchPlace>[0]> = {}): TouchPlace => {
	const at = touchPlace({ lines: selected, visible, controls, spare: [], zoom: 1, ...more });
	assert.ok(at);
	assert.ok(at.top >= visible.top && at.top + TOUCH_PILL <= visible.bottom, "in view");
	return at;
};
const covers = (at: TouchPlace, box: Box) =>
	at.x - 60 < box.right && at.x + 60 > box.left && at.top < box.bottom && at.top + TOUCH_PILL > box.top;

test("below the selection, past its handle", () => {
	assert.deepEqual(place([line(300, 100, 150)]), { x: 150, top: 320 + 28 + 8, below: true, points: true });
	assert.deepEqual(place(lines(300, 372)), { x: 326, top: 392 + 28 + 8, below: true, points: true });
});

test("near the top, where the phone's menu goes below: past the menu too", () => {
	assert.equal(place([line(100, 100, 150)]).top, 120 + 88 + 8);
	assert.equal(place([line(159)]).top, 179 + 88 + 8);
	assert.equal(place([line(160)]).top, 180 + 28 + 8);
	// Its start scrolled out of view.
	assert.equal(place(lines(20, 236)).top, 256 + 88 + 8);
});

test("near the message box: closer below, beside the handles and the row's controls", () => {
	const last = line(510, 24, 108);
	const at = place([last]);
	assert.equal(at.below, true);
	assert.equal(at.points, false, "moved to the side, its arrow would point at nothing");
	assert.ok(at.top >= last.bottom + 8);
	for (const control of controls) assert.ok(!covers(at, control));
	assert.ok(!covers(at, { left: 84, top: 510, right: 132, bottom: 558 }), "clear of the handle");
});

test("the button to the end is left free, but not at the price of standing below", () => {
	const toEnd: Box = { left: 179, top: 542, right: 211, bottom: 574 };
	const far = place([line(480, 150, 200)], { spare: [toEnd] });
	assert.ok(far.below && !covers(far, toEnd));
	const near = place([line(502, 24, 60)], { spare: [toEnd] });
	assert.ok(near.below);
	assert.ok(place(lines(-400, 900), { spare: [toEnd] }).top + TOUCH_PILL <= toEnd.top - 8);
});

test("no room below: above the phone's menu", () => {
	const at = place([line(585)]);
	assert.equal(at.below, false);
	assert.equal(at.top + TOUCH_PILL, 585 - 72 - 8);
});

test("a selection longer than the view: at the bottom, off the row and off the last line", () => {
	const at = place(lines(-400, 900));
	assert.deepEqual(at, { x: 195, top: 588 - 8 - TOUCH_PILL, below: false, points: false });
	const ends = lines(-400, 560);
	const above = place(ends);
	assert.ok(above.top + TOUCH_PILL <= (ends.at(-1)?.top ?? 0) - 8);
});

test("zoomed in, the phone's own sizes are smaller in the page's pixels", () => {
	assert.equal(place([line(300, 100, 150)], { zoom: 2 }).top, 320 + 14 + 8);
	const narrow = touchPlace({
		lines: [line(300, 100, 150)],
		visible: { left: 90, top: 250, right: 190, bottom: 450 },
		controls: [],
		spare: [],
		zoom: 3.9,
	});
	assert.equal(narrow?.x, 140);
});

test("nothing of it in view: no place", () => {
	assert.equal(touchPlace({ lines: [line(20)], visible, controls, spare: [], zoom: 1 }), undefined);
	assert.equal(touchPlace({ lines: [], visible, controls, spare: [], zoom: 1 }), undefined);
});

test("lines picked by a tap: the pill at their right end, the starts of the lines around free", () => {
	const visible = { left: 0, top: 100, right: 390, bottom: 500 };
	const row = (top: number) => ({ left: 0, top, right: 390, bottom: top + 20 });
	const below = pickPlace({ first: row(200), last: row(240), visible });
	assert.equal(below?.below, true);
	assert.equal(below?.top, 268);
	assert.ok(below !== undefined && below.x > 260);
	assert.equal(pickPlace({ first: row(440), last: row(470), visible })?.top, 388);
	assert.equal(pickPlace({ first: row(110), last: row(480), visible })?.top, 452);
	assert.equal(pickPlace({ first: row(20), last: row(40), visible }), undefined);
});

test("the card: under the words, in sight above the keyboard once it is up", () => {
	const height = 140;
	assert.equal(cardTop({ under: 300, visible, floor: 844, height }), 310);
	assert.equal(cardTop({ under: 600, visible, floor: 844, height }), 620 - 10 - height);
	assert.equal(cardTop({ under: undefined, visible, floor: 844, height }), 620 - 10 - height);
	// The keyboard up: the words are under it, or scrolled off the top.
	const less = { ...visible, bottom: 368 };
	assert.equal(cardTop({ under: 600, visible: less, floor: 508, height }), 368 - 10 - height);
	assert.equal(cardTop({ under: -40, visible: less, floor: 508, height }), 98);
});

test("the card with less room than it takes: over the message box, its foot above the keyboard", () => {
	const height = 140;
	assert.equal(cardTop({ under: 300, visible: { ...visible, bottom: 200 }, floor: 508, height }), 98);
	// A phone on its side: 143 px are left above the keyboard, the message box in most of them.
	assert.equal(cardTop({ under: 60, visible: { ...visible, top: 0, bottom: 11 }, floor: 143, height }), 3);
	assert.equal(cardTop({ under: 60, visible: { ...visible, top: 0, bottom: 11 }, floor: 143, height: 230 }), -87);
});
