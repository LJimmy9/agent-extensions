// Files shown as what they are in the card of a real page. Run with
// `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chromium> npm run test:browser`.

import assert from "node:assert/strict";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import { bash } from "../calls.ts";
import { opener, row, type SessionPage, sessionPage } from "./page.ts";

const skip = BROWSER_SKIP;
/** A picture of 2 by 2 pixels. */
const PIXELS = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4z8AARHDw/z8AIfAD/Tc1YuoAAAAASUVORK5CYII=";

let page: SessionPage;
before(async () => {
	if (skip !== false) return;
	page = await sessionPage({
		plugins: [fileURLToPath(new URL("../viewer-plugin", import.meta.url))],
		calls: () => [
			bash(
				`for n in a changed gone; do echo ${PIXELS} | base64 -d > $n.png; done; echo no > broken.png;` +
					" echo box > box.stl; : > empty.stl; echo m > model.glb; echo '<svg onload=x />' > d.svg; echo t > t.txt",
			),
		],
	});
	writeFileSync(join(page.work, "changed.png"), Buffer.concat([Buffer.from(PIXELS, "base64"), Buffer.from("more")]));
	rmSync(join(page.work, "gone.png"));
	appendFileSync(join(page.work, "t.txt"), "later\n");
	await page.browser.click("[data-turn-review-counts] button");
	await page.browser.settled("[role=dialog]");
});
after(() => page?.close());

const evaluate = <T>(expression: string) => page.browser.evaluate<T>(expression);
const open = async (name: string, shown: string) => {
	// A picture opened above it may still grow: a press goes to where the row stands once it stays there.
	await evaluate(`(async () => {
		const row = document.querySelector('${opener(name)}');
		row.scrollIntoView({ block: "nearest" });
		for (let before, same = 0; same < 4; ) {
			const { top } = row.getBoundingClientRect();
			same = top === before ? same + 1 : 0;
			before = top;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	})()`);
	await page.browser.click(opener(name));
	await page.browser.wait(`document.querySelector(${JSON.stringify(`${row(name)} ${shown}`)})?.checkVisibility()`);
};

it("draws a picture under its row, its pixels whole, and lets go of it", { skip }, async () => {
	await open("a.png", "img");
	const { width, natural, rendering, src } = await evaluate<Record<string, never>>(
		`(() => { const i = document.querySelector('[data-review-picture]'); return { width: i.getBoundingClientRect().width,
			natural: i.naturalWidth, rendering: getComputedStyle(i).imageRendering, src: i.src }; })()`,
	);
	assert.deepEqual([natural, rendering, width % 2, width > 100], [2, "pixelated", 0, true]);
	await page.browser.click(opener("a.png"));
	await page.browser.wait("document.querySelector('[data-review-picture]') === null");
	assert.equal(await evaluate(`fetch(${JSON.stringify(src)}).then(() => true, () => false)`), false);
});

it("has small pictures in the closed rows, and none for what can't be drawn", { skip }, async () => {
	await page.browser.wait(`document.querySelector('${row("a.png")} canvas:not([hidden])')`);
	assert.equal(await evaluate(`document.querySelector('${row("broken.png")} canvas').hidden`), true);
});

it("says that a file changed since, is gone or is no picture", { skip }, async () => {
	await open("changed.png", "img");
	assert.match(await page.browser.text(row("changed.png")), /2 × 2 · Changed since this turn/);
	await open("gone.png", "p");
	await page.browser.wait(`document.querySelector('${row("gone.png")}').textContent.includes("gone since")`);
	await open("broken.png", "[role=alert]");
	assert.match(await page.browser.text(`${row("broken.png")} [role=alert]`), /can't be shown/);
});

it("draws by another plugin's viewer while the row is open, and says what that says", { skip }, async () => {
	await open("box.stl", "[data-box]");
	assert.equal(await evaluate("window.boxes"), 1);
	await page.browser.click(opener("box.stl"));
	await page.browser.wait("window.boxes === 0");
	await open("empty.stl", "[role=alert]");
	assert.equal(await page.browser.text(`${row("empty.stl")} [role=alert]`), "An empty box.");
	await open("model.glb", "p");
	assert.match(await page.browser.text(row("model.glb")), /No installed plugin shows 3D models/);
});

it("shows an SVG as text, and opens a file in the File pane", { skip }, async () => {
	await open("d.svg", "[data-code-block]");
	assert.match(await page.browser.text(row("d.svg")), /onload=x/);
	assert.equal(await evaluate(`document.querySelectorAll('${row("d.svg")} img').length`), 0);
	await evaluate(
		`[...document.querySelectorAll('${row("d.svg")} button')].find((b) => b.textContent === "Open in File pane").click()`,
	);
	await page.browser.wait(`document.querySelector('[data-files-file$="/d.svg"]')`);
});
