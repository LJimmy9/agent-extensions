// The counts and the card's own controls on a real page: they stand as Pi's do beside them, and work by keys. Run with
// `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chromium> npm run test:browser`.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import { bash } from "../calls.ts";
import { row, type SessionPage, sessionPage } from "./page.ts";

const skip = BROWSER_SKIP;
const DOCK = "[role=dialog] [role=group]";
const COMMENT = `${row("b.txt")} button[aria-label*="omment on"]`;

let page: SessionPage;
before(async () => {
	if (skip !== false) return;
	page = await sessionPage({
		fill: (work) => {
			const git = (...args: string[]) =>
				execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b", ...args], { cwd: work });
			writeFileSync(join(work, "a.txt"), "one\ntwo\nthree\n");
			git("init", "-qb", "main");
			git("add", "-A");
			git("commit", "-qm", "one");
		},
		calls: () => [bash("mv a.txt b.txt")],
	});
});
after(() => page?.close());

const evaluate = <T>(expression: string) => page.browser.evaluate<T>(expression);
const press = async (key: string, code: number) => {
	// Enter presses a button only with the character it writes.
	const text = key === "Enter" ? { text: "\r" } : {};
	const event = { key, code: key, windowsVirtualKeyCode: code };
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...text });
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
};
const shown = () => evaluate<string>(`document.querySelector('${DOCK} [aria-pressed=true]').textContent`);

it("has the counts as high as Copy beside them, their icons as large and as dim", { skip }, async () => {
	const looks = await evaluate<string[]>(
		`[...document.querySelectorAll("[data-transcript-answer-foot] button")].map((button) => {
			const icon = button.querySelector("svg");
			let dim = 1;
			for (let at = icon; at !== button.parentElement; at = at.parentElement) dim *= getComputedStyle(at).opacity;
			return [button.getBoundingClientRect().height, icon.getBoundingClientRect().width, dim].join(" ");
		})`,
	);
	assert.equal(looks.length >= 3, true);
	assert.deepEqual(new Set(looks), new Set([looks[0]]));
});

it("changes between files and calls by a press and by the arrow keys", { skip }, async () => {
	await page.browser.click("[data-turn-review-counts] button");
	await page.browser.settled("[role=dialog]");
	assert.equal(await shown(), "1 file");
	await page.browser.click(`${DOCK} button:last-child`);
	await page.browser.wait(`document.querySelector('${DOCK} button:last-child').ariaPressed === "true"`);
	// The one shown stays, pressed again.
	await page.browser.click(`${DOCK} button:last-child`);
	assert.equal(await shown(), "1 tool call");
	await evaluate(`document.querySelector('${DOCK} button:last-child').focus()`);
	await press("ArrowLeft", 37);
	assert.equal(await evaluate("document.activeElement.textContent"), "1 file");
	await press("Enter", 13);
	await page.browser.wait(`document.querySelector('${DOCK} button').ariaPressed === "true"`);
});

it("has a renamed file in the Changes pane's amber", { skip }, async () => {
	await page.browser.wait(`document.querySelector('${row("b.txt")} [data-tone]')`);
	const [have, want] = await evaluate<[string, string]>(`(() => {
		const icon = document.querySelector('${row("b.txt")} [data-tone=renamed]');
		const like = document.createElement("i");
		like.style.cssText = "color: var(--semantic-color-text-on-secondary-fill-warning);" +
			"background: var(--semantic-color-background-fill-secondary-warning)";
		document.body.append(like);
		const of = (element) => [getComputedStyle(element).color, getComputedStyle(element).backgroundColor].join();
		const both = [of(icon), of(like)];
		like.remove();
		return both;
	})()`);
	assert.equal(have, want);
});

it("takes a comment by keys: Escape and Enter close it, and the focus goes back", { skip }, async () => {
	const field = `document.querySelector('${row("b.txt")} [data-review-comment] textarea')`;
	const back = `${field} === null && document.activeElement === document.querySelector('${COMMENT}')`;
	await page.browser.click(COMMENT);
	await page.browser.wait(`document.activeElement === ${field}`);
	const add = `document.querySelector('[data-review-comment] button:last-child').disabled`;
	assert.equal(await evaluate(add), true);
	await page.browser.call("Input.insertText", { text: "No" });
	await press("Escape", 27);
	await page.browser.wait(back);
	assert.equal(await evaluate("document.querySelector('[role=dialog]') !== null"), true);
	await page.browser.click(COMMENT);
	await page.browser.wait(`document.activeElement === ${field}`);
	assert.equal(await evaluate(`${field}.value`), "");
	await page.browser.call("Input.insertText", { text: "Why b?" });
	await page.browser.wait(`!${add}`);
	await press("Enter", 13);
	await page.browser.wait(back);
	assert.match(await page.browser.text("[data-composer] [role=textbox]"), /b\.txt[\s\S]*Why b\?/);
	assert.match(await evaluate(`document.querySelector('${COMMENT}').ariaLabel`), /^Comment added/);
});

it("closes by its button", { skip }, async () => {
	await page.browser.click("[role=dialog] button[aria-label=Close]");
	await page.browser.wait("document.querySelector('[role=dialog]') === null");
});
