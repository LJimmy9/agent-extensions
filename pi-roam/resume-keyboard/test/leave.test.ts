// Leaving, returning and the first tap, on a stand-in page: only what the rules touch.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { closeKeyboardOnReturn } from "../leave.ts";

type Page = EventTarget & { activeElement: unknown; visibilityState: string };
let page: Page;
let view: EventTarget;
let touchOnly = true;
let stop: () => void;

/** A text field that takes and leaves the page's focus. */
function field(value = "") {
	const own = {
		localName: "textarea",
		value,
		selectionStart: value.length,
		selectionEnd: value.length,
		setSelectionRange(start: number, end: number) {
			own.selectionStart = start;
			own.selectionEnd = end;
		},
		contains: (other: unknown) => other === own,
		focus() {
			page.activeElement = own;
			send("focusin", own);
		},
		blur() {
			page.activeElement = null;
		},
	};
	return own;
}

/** Sends an event as a person's (`isTrusted`), or a script's. */
function send(type: string, target: unknown = page, more: object = {}, isTrusted = true): void {
	const event = new Event(type);
	for (const [name, value] of Object.entries({ target, isTrusted, ...more }))
		Object.defineProperty(event, name, { value });
	page.dispatchEvent(event);
}
const show = (state: "hidden" | "visible") => {
	page.visibilityState = state;
	send("visibilitychange");
};
const press = (target: { focus(): void }) => {
	send("pointerdown", target, { pointerType: "touch" });
	target.focus();
};

beforeEach(() => {
	mock.timers.enable({ apis: ["setTimeout"] });
	touchOnly = true;
	page = Object.assign(new EventTarget(), { activeElement: null, visibilityState: "visible" });
	view = new EventTarget();
	const given = {
		document: page,
		matchMedia: () => ({
			get matches() {
				return touchOnly;
			},
		}),
		addEventListener: view.addEventListener.bind(view),
		navigator: { userActivation: { hasBeenActive: true } },
		scrollX: 0,
		scrollY: 0,
	};
	for (const [name, value] of Object.entries(given))
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	stop = closeKeyboardOnReturn().stop;
});
afterEach(() => {
	stop();
	mock.timers.reset();
});

it("lets go of the field as the page is left", () => {
	const box = field("draft");
	press(box);
	show("hidden");
	assert.equal(page.activeElement, null);
	assert.equal(box.value, "draft");
});

it("lets go at the return where the hidden page had no time to", () => {
	const box = field();
	press(box);
	page.visibilityState = "visible";
	send("visibilitychange");
	assert.equal(page.activeElement, null);
});

it("drops a script's focus for a while after a return, and never a press's", () => {
	const box = field();
	show("hidden");
	show("visible");
	box.focus();
	assert.equal(page.activeElement, null);
	press(box);
	assert.equal(page.activeElement, box);
	show("hidden");
	show("visible");
	mock.timers.tick(4000);
	box.focus();
	assert.equal(page.activeElement, box);
});

it("the first tap goes on where the caret was, the next one moves it", () => {
	const box = field("hello world");
	press(box);
	box.setSelectionRange(5, 5);
	show("hidden");
	show("visible");
	press(box);
	box.setSelectionRange(11, 11); // where the tap landed
	send("click", box);
	assert.equal(box.selectionStart, 5);
	send("pointerdown", box, { pointerType: "touch" });
	box.setSelectionRange(2, 2);
	send("click", box);
	assert.equal(box.selectionStart, 2);
});

it("the first tap goes on there too where the box became lower under the finger", () => {
	const box = field("hello world");
	press(box);
	box.setSelectionRange(5, 5);
	show("hidden");
	show("visible");
	press(box);
	box.setSelectionRange(11, 11);
	send("click", {}); // what is there now, or around both
	assert.equal(box.selectionStart, 5);
});

it("leaves the caret of a long press, and of a text that changed", () => {
	const box = field("hello world");
	press(box);
	box.setSelectionRange(5, 5);
	show("hidden");
	show("visible");
	press(box); // no click follows a long press
	box.setSelectionRange(8, 8);
	send("pointerdown", box, { pointerType: "touch" });
	send("click", box);
	assert.equal(box.selectionStart, 8);
	show("hidden");
	show("visible");
	box.value = "other";
	press(box);
	box.setSelectionRange(1, 1);
	send("click", box);
	assert.equal(box.selectionStart, 1);
});

it("does nothing with a mouse, nor while a real keyboard is in use", () => {
	const box = field();
	touchOnly = false;
	press(box);
	show("hidden");
	show("visible");
	assert.equal(page.activeElement, box);
	touchOnly = true;
	send("keydown", box, { key: "b", ctrlKey: true });
	show("hidden");
	show("visible");
	assert.equal(page.activeElement, box);
	press(box);
	show("hidden");
	assert.equal(page.activeElement, null);
});
