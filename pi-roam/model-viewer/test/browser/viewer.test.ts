// The viewer in the File pane of a real page: what it draws, when it draws, and that it lets go of all of it. Run with
// `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chromium with WebGL> npm run test:browser`.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BROWSER_SKIP, DESKTOP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { box, boxGlb, boxGltf, boxWithPictureIn, glb, obj, ply, stlBinary, stlText, usdz } from "../models.ts";
import { type Pane, pane } from "./pane.ts";

const skip = BROWSER_SKIP;
const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));

/**
 * What the page counts for the tests: draw calls, graphics contexts, blob addresses and workers. The canvas keeps its
 * picture so it can be read.
 */
const COUNTS = `
	const seen = (window.seen = { draws: 0, contexts: [], blobs: new Set(), workers: 0 });
	const getContext = HTMLCanvasElement.prototype.getContext;
	HTMLCanvasElement.prototype.getContext = function (kind, options) {
		const context = getContext.call(this, kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options);
		if (kind === "webgl2" && context && !seen.contexts.includes(context)) seen.contexts.push(context);
		return context;
	};
	for (const name of ["drawArrays", "drawElements"]) {
		const draw = WebGL2RenderingContext.prototype[name];
		WebGL2RenderingContext.prototype[name] = function (...args) { seen.draws++; return draw.apply(this, args); };
	}
	const { createObjectURL, revokeObjectURL } = URL;
	URL.createObjectURL = (blob) => { const url = createObjectURL.call(URL, blob); seen.blobs.add(url); return url; };
	URL.revokeObjectURL = (url) => { seen.blobs.delete(url); revokeObjectURL.call(URL, url); };
	const Real = Worker;
	window.Worker = class extends Real {
		constructor(...args) { super(...args); seen.workers++; }
		terminate() { seen.workers--; super.terminate(); }
	};
`;

type Picture = {
	/** The share of the canvas drawn on, and of its width and height. */
	readonly drawn: number;
	readonly across: number;
	readonly up: number;
	/** The mean colour of what is drawn. */
	readonly colour: readonly number[];
	/** Tells one picture from another. */
	readonly print: string;
};

const PICTURE = `(() => {
	const canvas = document.querySelector("[data-model-viewer] canvas");
	const copy = document.createElement("canvas");
	copy.width = 160; copy.height = 160;
	const pen = copy.getContext("2d");
	pen.drawImage(canvas, 0, 0, 160, 160);
	const { data } = pen.getImageData(0, 0, 160, 160);
	let count = 0, sum = [0, 0, 0], print = 0;
	const xs = new Set(), ys = new Set();
	for (let at = 0; at < data.length; at += 4) {
		print = (print * 31 + data[at] + data[at + 3]) | 0;
		if (data[at + 3] < 128) continue;
		count++; xs.add((at / 4) % 160); ys.add(Math.floor(at / 640));
		for (const channel of [0, 1, 2]) sum[channel] += data[at + channel];
	}
	return { drawn: count / 25600, across: xs.size / 160, up: ys.size / 160, colour: sum.map((each) => Math.round(each / count)), print: String(print) };
})()`;

let shown: Pane;
let folder: string;
before(async () => {
	if (skip !== false) return;
	folder = await realpath(await mkdtemp(join(tmpdir(), "model-viewer-test-")));
	shown = await pane();
	await shown.page.browser.call("Page.addScriptToEvaluateOnNewDocument", { source: COUNTS });
});
beforeEach(async () => {
	await shown?.page.browser.size(DESKTOP);
});
after(async () => {
	await shown?.close();
	if (folder !== undefined) await rm(folder, { recursive: true, force: true });
});

const file = async (name: string, bytes: Buffer | string) => {
	const path = join(folder, name);
	await mkdir(join(path, ".."), { recursive: true });
	await writeFile(path, bytes);
	return path;
};
const evaluate = <T>(expression: string) => shown.page.browser.evaluate<T>(expression);
const picture = () => evaluate<Picture>(PICTURE);
const draws = () => evaluate<number>("window.seen.draws");
/** Lets the page's next frames pass. */
const frames = (count: number) =>
	evaluate(
		`(async () => { for (let n = 0; n < ${count}; n++) await new Promise((next) => requestAnimationFrame(next)); return true; })()`,
	);
/** Waits until two frames pass without a drawing. */
async function rest(): Promise<number> {
	for (let before = -1; ; await frames(2)) {
		const now = await draws();
		if (now === before) return now;
		before = now;
	}
}
const text = (selector: string) => shown.page.browser.text(selector);

async function opens(path: string): Promise<Picture> {
	assert.deepEqual(await shown.show(path), { status: "shown", text: "" });
	await rest();
	const seen = await picture();
	assert.ok(seen.drawn > 0.05, `${path} is drawn`);
	assert.ok(Math.max(seen.across, seen.up) > 0.6 && seen.across < 1 && seen.up < 1, `${path} is framed`);
	return seen;
}

it("draws each format, framed, with its facts and nothing refused by the page", { skip }, async () => {
	const { browser } = shown.page;
	const gltf = "12 triangles · 1 × 1 × 1 m";
	const plain = "12 triangles · 1 × 1 × 1 units";
	const files = [
		[await file("box.glb", boxGlb()), gltf],
		[await file("box.gltf", boxGltf()), gltf],
		[await file("text.stl", stlText()), plain],
		[await file("binary.STL", stlBinary()), plain],
		[await file("box.obj", obj()), plain],
		[await file("box.ply", ply(true)), plain],
		[await file("box.usdz", usdz()), gltf],
	] as const;
	for (const [path, facts] of files) {
		const { colour } = await opens(path);
		if (path.endsWith("usdz")) assert.ok(colour[0]! > colour[1]! + 30, `its picture is on it: ${colour}`);
		assert.equal(await text("[data-model-facts]"), facts, path);
		assert.equal(await text("[data-model-note]"), "", path);
	}
	assert.deepEqual(await shown.show(await file("cloud.ply", ply(false))), { status: "shown", text: "" });
	assert.equal(await text("[data-model-facts]"), "8 points · 1 × 1 × 1 units");
	assert.deepEqual(browser.errors, []);
});

it("reads what Draco, Meshopt and KTX2 packed, and stops the decoders", { skip }, async () => {
	for (const name of ["draco", "meshopt", "ktx2-etc1s", "ktx2-uastc"]) {
		const { colour } = await opens(join(FIXTURES, `${name}.glb`));
		assert.match(await text("[data-model-facts]"), /^12 triangles · 1 × 1 × 1 m$/, name);
		assert.equal(await text("[data-model-note]"), "", name);
		// The red and cream squares' picture is on it: a lost one leaves it white.
		assert.ok(colour[0]! > colour[1]! + 30, `${name} has its picture: ${colour}`);
		assert.deepEqual(await evaluate("({ workers: seen.workers, blobs: seen.blobs.size })"), { workers: 0, blobs: 0 });
	}
	assert.deepEqual(shown.page.browser.errors, []);
});

it("frames a model of any size, wherever it stands", { skip }, async () => {
	for (const [name, options] of Object.entries({
		tiny: { size: 1e-5 },
		huge: { size: 1e6 },
		far: { size: 2, at: 5000 },
	}))
		await opens(await file(`${name}.glb`, boxGlb(options)));
});

it("shows what is there and names what lies in other files, asking for none", { skip }, async () => {
	const { browser } = shown.page;
	await opens(await file("no-picture.gltf", boxWithPictureIn("wood%20grain.png")));
	assert.match(await text("[data-model-note]"), /^Not shown: wood grain\.png\./);
	const asked =
		"performance.getEntriesByType('resource').map((each) => each.name).filter((name) => /wood/.test(name))";
	assert.deepEqual(await evaluate(asked), []);
	await opens(await file("materials.obj", obj("box.mtl")));
	assert.match(await text("[data-model-note]"), /box\.mtl/);
	await opens(await file("elsewhere.usdz", usdz(true)));
	assert.match(await text("[data-model-note]"), /^Not shown: squares\.png\./);
	const { json, binary } = box();
	const bad = {
		...json,
		bufferViews: (json.bufferViews as object[]).map((view, at) => (at === 2 ? { ...view, byteLength: 20 } : view)),
	};
	await opens(await file("bad-picture.glb", glb(bad, binary)));
	assert.equal(await text("[data-model-note]"), "One picture in this file could not be read.");
	// three.js says the picture's failure to the console too.
	assert.ok(browser.errors.splice(0).every((error) => /load texture/.test(error)));
});

it("says why a file does not show", { skip }, async () => {
	const large = await file("large.glb", boxGlb());
	await truncate(large, 300 * 1024 * 1024);
	const reasons = [
		[await file("cut.glb", boxGlb().subarray(0, 900)), /can't be read.*ends early/],
		[await file("noise.glb", Buffer.from("this is no model at all")), /can't be read/],
		[await file("noise.stl", "this is no model at all"), /no shapes|can't be read/],
		[await file("noise.obj", "this is no model at all"), /no shapes/],
		[await file("noise.ply", "this is no model at all"), /no shapes|can't be read/],
		[await file("noise.usdz", "this is no model at all"), /can't be read.*no USDZ/],
		[await file("cut.usdz", usdz().subarray(0, 900)), /can't be read/],
		[await file("nothing.glb", Buffer.alloc(0)), /can't be read/],
		[await file("empty.gltf", JSON.stringify({ asset: { version: "2.0" }, scenes: [{ nodes: [] }] })), /no shapes/],
		[await file("elsewhere.gltf", boxGltf("scene.bin")), /shapes are in other files \(scene\.bin\)/],
		[large, /too large.*300 MB.*256 MB/],
	] as const;
	for (const [path, reason] of reasons) {
		const { status, text } = await shown.show(path);
		assert.equal(status, "failed", path);
		assert.match(text, reason, path);
		assert.equal(await evaluate("seen.contexts.filter((each) => !each.isContextLost()).length"), 0, path);
	}
	shown.page.browser.errors.splice(0);
});

it("draws only when something changes: a turn, a zoom, an animation that plays", { skip }, async () => {
	const { browser } = shown.page;
	const first = await opens(await file("moving.glb", boxGlb({ moving: true })));
	const still = await rest();
	await frames(20);
	assert.equal(await draws(), still, "at rest");

	const canvas = await browser.box("[data-model-viewer] canvas");
	await browser.drag("[data-model-viewer] canvas", canvas.x + canvas.width * 0.8, canvas.y + canvas.height / 2);
	await rest();
	const turned = await picture();
	assert.notEqual(turned.print, first.print, "a drag turns it");
	const point = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
	await browser.call("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: 0, deltaY: 400 });
	await frames(3);
	await rest();
	assert.ok((await picture()).drawn < turned.drawn * 0.9, "the wheel zooms out");
	await browser.click("[data-model-reset]");
	await rest();
	assert.equal((await picture()).print, first.print, "reset is the first view");

	assert.equal(await text("[data-model-play]"), "Play");
	const before = await draws();
	await browser.click("[data-model-play]");
	await frames(15);
	assert.ok((await draws()) - before >= 10, "it plays");
	assert.equal(await text("[data-model-play]"), "Pause");
	await browser.click("[data-model-play]");
	const paused = await rest();
	await frames(20);
	assert.equal(await draws(), paused, "paused");
});

const CLIPS = "[data-model-clips]";
const option = (index: number) => `[data-model-clip="${index}"]`;
/** Closed, its list hidden: Base UI keeps it in the page, for picking by typing. */
const closed = () =>
	shown.page.browser.wait(
		`document.querySelector('${CLIPS}').ariaExpanded === "false" && !document.querySelector('[data-model-clip]')?.clientHeight`,
	);
const focused = (selector: string) => evaluate<boolean>(`document.activeElement?.matches('${selector}') === true`);

it("plays the animation picked from Pi's own list, by mouse and by keys", { skip }, async () => {
	const { browser } = shown.page;
	await opens(await file("clips.glb", boxGlb({ moving: true })));
	assert.equal(await text(CLIPS), "Turn");
	assert.equal(await evaluate(`document.querySelector('${CLIPS}').ariaLabel`), "Animation");

	await browser.click(CLIPS);
	await browser.settled(option(1));
	await browser.click(option(1));
	await closed();
	assert.equal(await text(CLIPS), "Lift");
	assert.equal(await text("[data-model-play]"), "Pause", "a pick plays");
	assert.equal(await focused(CLIPS), true, "the focus is back");
	const before = await draws();
	await frames(15);
	assert.ok((await draws()) - before >= 10, "it moves");
	await browser.click("[data-model-play]");

	await evaluate(`(document.querySelector('${CLIPS}').focus(), true)`);
	await browser.enter();
	await browser.settled(option(1));
	await browser.escape();
	await closed();
	assert.equal(await text("[data-model-play]"), "Play", "Escape picks nothing");
	assert.equal(await focused(CLIPS), true);
});

it("lets go of everything when its tab closes", { skip }, async () => {
	const { browser } = shown.page;
	await opens(await file("one.glb", boxGlb({ moving: true })));
	await browser.click("[data-model-play]");
	const lost = "seen.contexts[0].isContextLost()";
	assert.equal(await evaluate(lost), false);
	// The tab's close, without leaving the page: a tab beside it shows then.
	await evaluate(
		"[...document.querySelectorAll('[role=tab]')].find((tab) => tab.textContent.includes('one.glb')).parentElement.querySelector('button:not([role=tab])').click()",
	);
	await browser.wait(`document.querySelector('[data-files-file$="one.glb"]') === null`);
	assert.equal(await evaluate(lost), true);
	// Its animation played: it no longer does.
	await rest();
	assert.equal(await evaluate("seen.blobs.size"), 0);
});

it("loads the 3D engine only for a model", { skip }, async () => {
	const engines =
		"performance.getEntriesByType('resource').filter((each) => /engine-[^/]*\\.JS/.test(each.name)).length";
	await shown.show(await file("notes.txt", "no model"));
	assert.equal(await evaluate(engines), 0);
	await opens(await file("two.glb", boxGlb()));
	assert.equal(await evaluate(engines), 1);
	assert.equal(
		await evaluate(
			"performance.getEntriesByType('resource').filter((each) => /(draco|basis)-/.test(each.name)).length",
		),
		0,
	);
});

it("turns and zooms by touch on a phone, inside its width", { skip }, async () => {
	const { browser } = shown.page;
	await browser.size(PHONE);
	const first = await opens(await file("phone.glb", boxGlb({ moving: true })));
	const { x, y, width, height } = await browser.box("[data-model-viewer] canvas");
	assert.ok(x >= 0 && x + width <= PHONE.width && height > 300, `${x} ${width} ${height}`);
	await browser.swipe(x + width * 0.3, y + height / 2, x + width * 0.7, y + height / 2);
	await rest();
	const turned = await picture();
	assert.notEqual(turned.print, first.print, "a finger turns it");
	const pinch = (type: string, apart: number) =>
		browser.call("Input.dispatchTouchEvent", {
			type,
			touchPoints:
				type === "touchEnd"
					? []
					: [-1, 1].map((side, id) => ({ x: x + width / 2 + side * apart, y: y + height / 2, id })),
		});
	await pinch("touchStart", 120);
	for (const apart of [100, 80, 60]) await pinch("touchMove", apart);
	await pinch("touchEnd", 0);
	await rest();
	assert.ok((await picture()).drawn < turned.drawn * 0.7, "two fingers zoom");
	assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
});

/** Shows nine rows of `name` in a list outside the File pane, those in `rows` open, one after the other. */
async function list(name: string, rows: readonly number[]): Promise<void> {
	await shown.show(await file(name, boxGlb({ moving: true })));
	for (const row of rows) {
		await shown.page.browser.click(`[data-row="${row}"] > button`);
		await shown.page.browser.wait(`document.querySelector('[data-row="${row}"] canvas')?.clientHeight > 0`);
	}
	await rest();
}
const scrolled = () => evaluate<number>("document.querySelector('[data-list]').scrollTop");
const held = () => evaluate<boolean>("document.querySelector('[data-held]') !== null");
const LIVE = "seen.contexts.filter((each) => !each.isContextLost()).length";

it(
	"lets a list scroll over it until it is pressed, and again after a press elsewhere or Escape",
	{ skip },
	async () => {
		const { browser } = shown.page;
		await list("wheel.list", [1]);
		const { x, y, width, height } = await browser.box('[data-row="1"] canvas');
		const box = await browser.box('[data-row="1"] [data-model-viewer]');
		assert.equal(box.height, 300);
		const middle = { x: x + width / 2, y: y + height / 2 };
		const wheel = async (deltaY: number) => {
			await browser.call("Input.dispatchMouseEvent", { type: "mouseWheel", ...middle, deltaX: 0, deltaY });
			await frames(15);
		};
		const first = await picture();
		await wheel(60);
		assert.ok((await scrolled()) > 0, "the wheel scrolls the list");
		assert.equal((await picture()).print, first.print);
		await wheel(-500);
		assert.equal(await scrolled(), 0);

		// A mouse's first drag turns it at once, and from then on the wheel zooms.
		await browser.drag('[data-row="1"] canvas', x + width * 0.7, middle.y);
		await rest();
		const turned = await picture();
		assert.notEqual(turned.print, first.print);
		assert.equal(await held(), true);
		await wheel(300);
		assert.equal(await scrolled(), 0);
		assert.ok((await picture()).drawn < turned.drawn);

		await browser.escape();
		assert.equal(await held(), false);
		await wheel(60);
		assert.ok((await scrolled()) > 0, "after Escape the list scrolls");
		await wheel(-500);
		await browser.click('[data-row="1"] canvas');
		assert.equal(await held(), true);
		await browser.click('[data-row="9"] > button');
		assert.equal(await held(), false);
		await shown.show(await file("notes.txt", "none"));
	},
);

it("stays held while its list of animations is open, whose Escape is its own", { skip }, async () => {
	const { browser } = shown.page;
	await list("clips.list", [1]);
	await browser.click('[data-row="1"] canvas');
	assert.equal(await held(), true);
	await browser.click(CLIPS);
	await browser.settled(option(1));
	await browser.escape();
	await closed();
	assert.equal(await held(), true, "Escape closes the list alone");
	await browser.click(CLIPS);
	await browser.settled(option(1));
	await browser.click(option(1));
	await closed();
	assert.equal(await text(CLIPS), "Lift");
	assert.equal(await held(), true, "a pick is not a press elsewhere");
	await browser.escape();
	assert.equal(await held(), false);
	await shown.show(await file("notes.txt", "none"));
});

it("lets a finger scroll the list over it until a tap", { skip }, async () => {
	const { browser } = shown.page;
	await browser.size(PHONE);
	await list("touch.list", [1]);
	const { x, y, width, height } = await browser.box('[data-row="1"] canvas');
	const up = () => browser.swipe(x + width / 2, y + height * 0.8, x + width / 2, y + height * 0.2);
	const first = await picture();
	await up();
	await rest();
	assert.ok((await scrolled()) > 30, "the swipe scrolls");
	assert.equal(await held(), false);
	assert.equal((await picture()).print, first.print);
	await evaluate("(document.querySelector('[data-list]').scrollTop = 0, true)");
	await frames(10);
	const finger = [{ x: x + width / 2, y: y + height / 2 }];
	await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: finger });
	await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await browser.wait("document.querySelector('[data-held]') !== null");
	assert.equal(await held(), true);
	const from = await scrolled();
	await up();
	await rest();
	assert.equal(await scrolled(), from);
	assert.notEqual((await picture()).print, first.print, "after a tap the swipe turns it");
	await browser.size(DESKTOP);
});

it("keeps six models live in a list, the rest as pictures a press wakes, and leaks none", { skip }, async () => {
	const { browser } = shown.page;
	await list("many.list", [1, 2, 3, 4, 5, 6, 7, 8]);
	assert.equal(await evaluate(LIVE), 6);
	const stills =
		"[...document.querySelectorAll('[data-model-still]')].map((each) => each.closest('[data-row]').dataset.row)";
	assert.deepEqual(await evaluate(stills), ["1", "2"]);
	const still = await picture();
	assert.ok(still.drawn > 0.05, "its picture stands");
	await evaluate("(document.querySelector('[data-row=\"1\"]').scrollIntoView(), true)");
	await browser.click('[data-row="1"] canvas');
	await browser.wait("document.querySelector('[data-row=\"1\"] [data-model-still]') === null");
	assert.deepEqual(await evaluate(stills), ["2", "3"]);
	assert.equal(await evaluate(LIVE), 6);
	assert.equal(await held(), true);
	for (let time = 0; time < 12; time++) {
		await browser.click('[data-row="1"] > button');
		await frames(time % 3);
	}
	for (const row of [2, 3, 4, 5, 6, 7, 8]) await browser.click(`[data-row="${row}"] > button`);
	await browser.wait(`document.querySelectorAll('[data-row] [data-model-facts]').length === 1 && ${LIVE} === 1`);
	await browser.click('[data-row="1"] > button');
	await browser.wait(`${LIVE} === 0`);
	assert.equal(await evaluate("seen.blobs.size"), 0);
	assert.deepEqual(browser.errors, []);
});
