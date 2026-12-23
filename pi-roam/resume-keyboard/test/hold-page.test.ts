// Whose a finger's drag is while the keyboard is up in Radius: Pi's, where something of it scrolls, or nobody's.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { holdPage, scrolls } from "../hold-page.ts";

let page: EventTarget;
let life: AbortController;
let collapsed = true;
let caret: { top: number; bottom: number; left: number } | undefined;

function box(parentElement: unknown, scrollTop = 0, scrollHeight = 100, overflowY = "auto"): Element {
	return { parentElement, scrollTop, scrollHeight, clientHeight: 100, overflowY } as unknown as Element;
}

/** A finger that comes down at (100, 100) and goes to (`x`, `y`) `after` ms later; whether the page was held for it. */
function drag(target: Element, x: number, y: number, after = 50): boolean {
	const send = (type: string, clientX: number, clientY: number, timeStamp: number) => {
		const event = new Event(type, { cancelable: true });
		for (const [name, value] of Object.entries({ target, touches: [{ clientX, clientY }], timeStamp }))
			Object.defineProperty(event, name, { value });
		page.dispatchEvent(event);
		return event.defaultPrevented;
	};
	send("touchstart", 100, 100, 0);
	return send("touchmove", x, y, after);
}

beforeEach(() => {
	const field = {
		localName: "div",
		isContentEditable: true,
		matches: () => false,
		contains: () => caret !== undefined,
	};
	page = Object.assign(new EventTarget(), {
		activeElement: field,
		getSelection: () => ({ focusNode: { childNodes: [] }, focusOffset: 0, isCollapsed: collapsed }),
		createRange: () => ({ setStart: () => {}, getBoundingClientRect: () => ({ height: 20, ...caret }) }),
	});
	Object.defineProperty(globalThis, "Text", { value: class {}, configurable: true, writable: true });
	life = new AbortController();
	caret = undefined;
	Object.defineProperty(globalThis, "addEventListener", {
		value: page.addEventListener.bind(page),
		configurable: true,
		writable: true,
	});
	Object.defineProperty(globalThis, "document", { value: page, configurable: true, writable: true });
	Object.defineProperty(globalThis, "getComputedStyle", {
		value: ({ overflowY }: { overflowY: string }) => ({ overflowY }),
		configurable: true,
		writable: true,
	});
	holdPage(life.signal);
});
afterEach(() => life.abort());

it("tells what scrolls by a drag, and which way", () => {
	const list = box(null, 0, 500);
	assert.equal(scrolls(box(list), 20), false);
	assert.equal(scrolls(box(list), -20), true);
	assert.equal(scrolls(box(box(null, 400, 500)), -20), false);
	assert.equal(scrolls(box(box(null, 400, 500)), 20), true);
	assert.equal(scrolls(box(null, 50, 500, "hidden"), 20), false);
});

it("holds the page for a drag that nothing scrolls for, up and down", () => {
	assert.equal(drag(box(null), 100, 120), true);
	assert.equal(drag(box(null), 100, 80), true);
	assert.equal(drag(box(box(null, 0, 500)), 100, 80), false);
	assert.equal(drag(box(box(null, 0, 500)), 100, 120), true);
});

it("leaves a tap whose finger wobbles alone", () => {
	assert.equal(drag(box(null), 100, 105), false);
	assert.equal(drag(box(null), 101, 96), false);
	assert.equal(drag(box(null), 100, 107), true);
});

it("leaves a drag across alone", () => {
	assert.equal(drag(box(null), 130, 110), false);
});

it("leaves the caret and a selection to the finger", () => {
	caret = { top: 95, bottom: 115, left: 105 };
	assert.equal(drag(box(null), 100, 120), false);
	caret = { top: 95, bottom: 115, left: 300 };
	assert.equal(drag(box(null), 100, 120), true);
	assert.equal(drag(box(null), 100, 120, 400), false);
	collapsed = false;
	assert.equal(drag(box(null), 100, 120), false);
	collapsed = true;
});

it("holds nothing once the writing is over", () => {
	life.abort();
	assert.equal(drag(box(null), 100, 120), false);
});
