// The box the phone goes by as it makes room for its keyboard, on a stand-in for the message box: a text 900 px tall that
// scrolls in a box 200 px tall, the buttons and the page's edge 100 px below it.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { aim, isDocked, scrollerOf, showCaret, shown } from "../aim.ts";

const body = {};
let collapsed = true;
let page: EventTarget & { body: object; getSelection: () => unknown; createRange: () => unknown };
let around: ReturnType<typeof box>;
let field: ReturnType<typeof box>;

function box(top: number, bottom: number, overflowY: string, parentElement: unknown) {
	return {
		scrollTop: 0,
		style: {
			removeProperty(name: string) {
				delete (this as Record<string, unknown>)[name.replace(/-./g, (dash) => dash.slice(1).toUpperCase())];
			},
		} as Record<string, unknown> & { removeProperty: (name: string) => void },
		overflowY,
		parentElement,
		isContentEditable: true,
		closest: (_: string): unknown => ({}),
		contains: () => true,
		getBoundingClientRect: () => ({ top, bottom }),
	};
}
const html = (element: unknown) => element as HTMLElement;

beforeEach(() => {
	mock.timers.enable({ apis: ["setTimeout"] });
	page = Object.assign(new EventTarget(), { body, getSelection: () => null, createRange: () => null });
	around = box(544, 744, "scroll", body);
	field = box(244, 1144, "visible", around);
	around.scrollTop = 300;
	const given = {
		document: page,
		innerHeight: 844,
		getComputedStyle: (element: { overflowY: string }) => ({ overflowY: element.overflowY, paddingBottom: "8px" }),
	};
	for (const [name, value] of Object.entries(given))
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterEach(() => mock.timers.reset());

it("tells what shows of a long text", () => {
	assert.equal(scrollerOf(html(field)), around);
	assert.deepEqual(shown(html(field)), { top: 544, bottom: 744 });
	assert.equal(isDocked(html(field)), true);
	field.closest = () => null;
	assert.equal(isDocked(html(field)), false);
});

it("the field is as tall as what shows of it and reaches the page's edge, unseen, its text where it was", () => {
	let done = 0;
	aim(html(field), 844, () => done++);
	const { height, marginBottom, paddingBottom, clipPath, overflow } = field.style;
	assert.deepEqual(
		{ height, marginBottom, paddingBottom, clipPath, overflow },
		{
			height: "300px",
			marginBottom: "-100px",
			paddingBottom: "108px",
			clipPath: "inset(0 0 100px 0)",
			overflow: "hidden",
		},
	);
	assert.deepEqual([field.scrollTop, around.scrollTop], [300, 0]);
	mock.timers.tick(800);
	assert.equal(done, 1);
	assert.deepEqual(Object.keys(field.style), ["removeProperty"]);
	assert.equal(around.scrollTop, 300);
});

it("a key or a touch ends it at once, and only once", () => {
	let done = 0;
	aim(html(field), 844, () => done++);
	page.dispatchEvent(new Event("beforeinput"));
	page.dispatchEvent(new Event("touchstart"));
	mock.timers.tick(800);
	assert.equal(done, 1);
	assert.equal(field.style.height, undefined);
});

it("ended from outside it tells nobody", () => {
	let done = 0;
	const end = aim(html(field), 844, () => done++);
	end?.();
	mock.timers.tick(800);
	assert.equal(done, 0);
	assert.equal(around.scrollTop, 300);
});

it("a text cut off below its caret scrolls to it", () => {
	let caret = { top: 760, bottom: 780, height: 20 };
	page.getSelection = () => ({ focusNode: { childNodes: [] }, focusOffset: 0, isCollapsed: collapsed });
	Object.defineProperty(globalThis, "Text", { value: class {}, configurable: true, writable: true });
	page.createRange = () => ({ setStart: () => {}, getBoundingClientRect: () => caret });
	showCaret(html(field));
	assert.equal(around.scrollTop, 336);
	caret = { top: 600, bottom: 620, height: 20 };
	showCaret(html(field));
	assert.equal(around.scrollTop, 336);
	caret = { top: 500, bottom: 520, height: 20 };
	showCaret(html(field));
	assert.equal(around.scrollTop, 292);
	// With text selected, its lower end is no caret.
	collapsed = false;
	caret = { top: 760, bottom: 780, height: 20 };
	showCaret(html(field));
	assert.equal(around.scrollTop, 292);
});
