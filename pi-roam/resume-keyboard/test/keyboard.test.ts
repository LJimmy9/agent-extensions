// What the page says about the keyboard, on a stand-in page: only what the rules touch.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { followKeyboard } from "../keyboard.ts";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X)";
let page: EventTarget & { activeElement: unknown; documentElement: ReturnType<typeof element>; body: null };
let viewport: EventTarget & { width: number; height: number; scale: number; offsetTop: number };
let view: EventTarget;
let changed: () => void = () => {};
let active = true;
let stop: () => void = () => {};

function element(more: object = {}) {
	const attributes = new Map<string, string>();
	const properties = new Map<string, string>();
	return {
		attributes,
		properties,
		clientHeight: 844,
		style: {
			setProperty: (name: string, value: string) => properties.set(name, value),
			removeProperty: (name: string) => properties.delete(name),
			getPropertyValue: (name: string) => properties.get(name) ?? "",
		},
		setAttribute: (name: string, value: string) => attributes.set(name, value),
		removeAttribute: (name: string) => attributes.delete(name),
		getAttribute: (name: string) => attributes.get(name) ?? null,
		toggleAttribute: (name: string, on: boolean) => (on ? attributes.set(name, "") : attributes.delete(name)),
		...more,
	};
}

/** The page's own `focus`, which notes how each field was focused. */
class StandIn {
	how: unknown[] = [];
	focus(options?: unknown): void {
		this.how.push(options);
	}
}

/** The message box, and its field. */
function messageBox() {
	const box = {
		...element(),
		send: 790,
		getBoundingClientRect: () => ({ bottom: 838 }),
		querySelector: () => ({ getBoundingClientRect: () => ({ bottom: box.send }) }),
	};
	const field = Object.assign(new StandIn(), {
		localName: "textarea",
		isContentEditable: true,
		style: element().style,
		scrollTop: 0,
		parentElement: null,
		matches: () => false,
		closest: () => box,
		isConnected: true,
		contains: (other: unknown): boolean => other === field,
		getBoundingClientRect: () => ({ top: 764, bottom: 800 }),
	});
	return { box, field };
}

function follow({ framed, userAgent }: { framed: boolean; userAgent: string }): void {
	viewport = Object.assign(new EventTarget(), { width: 390, height: 844, scale: 1, offsetTop: 0 });
	page = Object.assign(new EventTarget(), {
		activeElement: null,
		documentElement: element(),
		body: null,
		getSelection: () => null,
	});
	view = new EventTarget();
	const given = {
		document: page,
		HTMLElement: StandIn,
		getComputedStyle: () => ({ overflowY: "visible" }),
		window: undefined as unknown,
		addEventListener: view.addEventListener.bind(view),
		navigator: { userAgent },
		screen: { width: 390, height: 844 },
		innerHeight: 844,
		innerWidth: 390,
		scrollY: 0,
		ResizeObserver: class {
			observe() {}
			disconnect() {}
		},
		MutationObserver: class {
			constructor(heard: () => void) {
				changed = heard;
			}
			observe() {}
			disconnect() {}
		},
	};
	given.window = { visualViewport: viewport, parent: framed ? {} : undefined };
	if (!framed) (given.window as { parent: unknown }).parent = given.window;
	for (const [name, value] of Object.entries(given))
		Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	stop = followKeyboard(() => active);
}

/** A person's press: iOS opens the keyboard for a focus given while it is handled. */
function press(type = "pointerdown", target: unknown = null): void {
	const event = new Event(type);
	Object.defineProperty(event, "isTrusted", { value: true });
	if (target !== null) Object.defineProperty(event, "target", { value: target });
	view.dispatchEvent(event);
}

/** Moves the focus to `field`, or away from it, and lets the page look. */
async function focus(field: unknown): Promise<void> {
	page.activeElement = field;
	const event = new Event(field === null ? "focusout" : "focusin");
	if (field !== null) Object.defineProperty(event, "target", { value: field });
	page.dispatchEvent(event);
	await Promise.resolve();
	mock.timers.tick(0);
}
const says = () => page.documentElement.attributes.get("data-jl-keyboard");

beforeEach(() => {
	mock.timers.enable({ apis: ["setTimeout"] });
	active = true;
});
afterEach(() => {
	stop();
	mock.timers.reset();
});

it("in Radius on an iPhone, the keyboard is up while a field has the focus", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const { box, field } = messageBox();
	press();
	await focus(field);
	assert.equal(says(), "assumed");
	assert.equal(box.attributes.has("data-keyboard-up"), true);
	assert.equal(page.documentElement.properties.get("--jl-keyboard-top"), "388px");
	assert.equal(page.documentElement.properties.get("--jl-keyboard-bottom"), "0px");
	await focus(null);
	assert.equal(says(), undefined);
	assert.equal(box.attributes.size + page.documentElement.properties.size, 0);
});

it("a focus no press gave opens no keyboard on an iPhone, until the field is tapped", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const { field } = messageBox();
	press();
	await new Promise((resolve) => setImmediate(resolve)); // the press is over
	await focus(field);
	assert.equal(says(), undefined);
	press("click", field);
	assert.equal(says(), "assumed");
});

it("the keyboard is gone with a field taken out of the page, though no event says so", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const { box, field } = messageBox();
	press();
	await focus(field);
	page.activeElement = null;
	field.isConnected = false;
	changed();
	assert.equal(says(), undefined);
	assert.equal(box.attributes.size, 0);
});

it("steps back where Radius tells the keyboard's height as its bottom inset", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const { box, field } = messageBox();
	press();
	await focus(field);
	page.documentElement.style.setProperty("--safe-area-inset-bottom", "380px");
	changed();
	assert.equal(says(), undefined);
	assert.equal(box.attributes.size, 0);
});

it("on a page of its own, the visual viewport says it, and Pi marks its own box", async () => {
	follow({ framed: false, userAgent: IPHONE });
	const { box, field } = messageBox();
	await focus(field);
	assert.equal(says(), undefined);
	Object.assign(viewport, { height: 464, offsetTop: 100 });
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), "measured");
	assert.equal(page.documentElement.properties.get("--jl-keyboard-top"), "100px");
	assert.equal(page.documentElement.properties.get("--jl-keyboard-bottom"), "280px");
	assert.equal(box.attributes.size, 0);
	const low = () => page.documentElement.attributes.has("data-jl-keyboard-low");
	assert.equal(low(), false);
	Object.assign(viewport, { height: 132, offsetTop: 0 });
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(low(), true);
	Object.assign(viewport, { height: 844, offsetTop: 0 });
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), undefined);
	assert.equal(low(), false);
});

it("says nothing with a real keyboard, and cleans up when it stops", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const { box, field } = messageBox();
	active = false;
	await focus(field);
	assert.equal(says(), undefined);
	active = true;
	press();
	await focus(field);
	assert.equal(says(), "assumed");
	stop();
	assert.equal(says(), undefined);
	assert.equal(box.attributes.size, 0);
});

it("a small screen's keyboard takes more of it", async () => {
	follow({ framed: true, userAgent: IPHONE });
	Object.assign(globalThis.screen, { width: 320, height: 568 });
	Object.assign(globalThis, { innerWidth: 320, innerHeight: 568 });
	const { field } = messageBox();
	press();
	await focus(field);
	assert.equal(page.documentElement.properties.get("--jl-keyboard-top"), "305px");
	await focus(null);
	// On its side at least one line and Send have room.
	Object.assign(globalThis, { innerWidth: 568, innerHeight: 300 });
	press();
	await focus(field);
	assert.equal(page.documentElement.properties.get("--jl-keyboard-top"), "212px");
});

it("in a frame, a field focused by a script is shown by the phone too, and focused once", () => {
	follow({ framed: true, userAgent: "Android" });
	const { field } = messageBox();
	field.focus({ preventScroll: true, focusVisible: true });
	assert.deepEqual(field.how, [{ preventScroll: false, focusVisible: true }]);
	active = false;
	field.focus({ preventScroll: true });
	assert.deepEqual(field.how[1], { preventScroll: true });
	active = true;
	// Another field keeps it, and is focused once more where it stands then (below).
	const search = Object.assign(new StandIn(), { localName: "input", matches: () => false, closest: () => null });
	search.focus({ preventScroll: true });
	assert.deepEqual(search.how, [{ preventScroll: true }]);
	// No keyboard comes for a button.
	const button = Object.assign(new StandIn(), { localName: "button" });
	button.focus({ preventScroll: true });
	assert.deepEqual(button.how, [{ preventScroll: true }]);
	stop();
	field.focus({ preventScroll: true });
	assert.deepEqual(field.how[2], { preventScroll: true });
});

it("a key in Radius brings the message box's foot above the keyboard with the caret", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const { field } = messageBox();
	press();
	await focus(field);
	const pad = () => (page.documentElement.style as { scrollPaddingBottom?: string }).scrollPaddingBottom;
	assert.equal(pad(), "56px");
	// A field far from the page's foot asks for no more than itself.
	Object.assign(field, { closest: () => null, getBoundingClientRect: () => ({ top: 100, bottom: 140 }) });
	await focus(null);
	press();
	await focus(field);
	assert.equal(pad(), "12px");
});

it("a Send that hangs below the page raises the message box by as much", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const { box, field } = messageBox();
	const raised = () => page.documentElement.properties.get("--jl-keyboard-send");
	press();
	await focus(field);
	assert.equal(raised(), undefined);
	await focus(null);
	box.send = 889;
	press();
	await focus(field);
	assert.equal(raised(), "45px");
	await focus(null);
	assert.equal(raised(), undefined);
});

it("in a frame, a field elsewhere is focused once more in the same press, so the phone shows it", async () => {
	follow({ framed: true, userAgent: IPHONE });
	const search = Object.assign(new StandIn(), {
		localName: "input",
		parentElement: null,
		matches: () => false,
		closest: () => null,
		getBoundingClientRect: () => ({ top: 60, bottom: 100 }),
	});
	press();
	await focus(search);
	assert.deepEqual(search.how, [undefined]);
	assert.equal(says(), "assumed");
});

it("on a page of its own, a phone turned with the keyboard up still has it up", async () => {
	follow({ framed: false, userAgent: IPHONE });
	const { box, field } = messageBox();
	press();
	await focus(field);
	Object.assign(viewport, { height: 464 });
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), "measured");
	Object.assign(viewport, { width: 844, height: 158 });
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), "measured");
	// Pi takes the turned page for a whole one and doesn't mark its message box.
	assert.equal(box.attributes.has("data-keyboard-up"), true);
	Object.assign(viewport, { height: 340 });
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), undefined);
	assert.equal(box.attributes.size, 0);
});

it("a keyboard over the page counts where the phone tells of a finer pointer than a finger", async () => {
	follow({ framed: false, userAgent: "Android" });
	active = false;
	const { field } = messageBox();
	await focus(field);
	assert.equal(says(), undefined);
	viewport.height = 508;
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), "measured");
	assert.equal(page.documentElement.properties.get("--jl-keyboard-bottom"), "336px");
	viewport.height = 844;
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), undefined);
});

it("a window made lower on a computer is no keyboard", async () => {
	follow({ framed: false, userAgent: "Linux" });
	active = false;
	const { field } = messageBox();
	await focus(field);
	page.documentElement.clientHeight = 508;
	viewport.height = 508;
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(says(), undefined);
});
