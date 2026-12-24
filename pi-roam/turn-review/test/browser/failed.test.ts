// Failed calls on a real page, a phone's: the count under the answer, the card's rows and its foot say the same, and a
// press on the count leads to the first. Run with `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chromium> npm run test:browser`.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { BROWSER_SKIP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { bash, type Call, script } from "../calls.ts";
import { opener, row, type SessionPage, sessionPage } from "./page.ts";

const skip = BROWSER_SKIP;
const code = (text: string): Call => ["codemode", { code: text }];
const COUNTS = "[data-turn-review-counts] button";
const FAILED = `${COUNTS}[aria-label*="failed"]`;

let page: SessionPage;
before(async () => {
	if (skip !== false) return;
	page = await sessionPage({
		viewport: PHONE,
		calls: () => [
			// More rows than the card has room for.
			...Array.from({ length: 12 }, (_, at) => bash(`echo ${at}`)),
			code(
				`// Nested\n${[...Array.from({ length: 9 }, (_, at) => `echo in ${at}`), "ls none.txt", "exit 3"]
					.map((command) => `await tools.bash(${JSON.stringify({ command })});`)
					.join("\n")}`,
			),
			bash("echo said; exit 4"),
			code('// Thrown\nawait tools.bash({ command: "true" });\nthrow new Error("by itself");'),
			code('// Stopped\ntools.bash({ command: "sleep 20" });\nawait tools.bash({ command: "true" });\nreturn 1;'),
			script(bash("true"), bash("true")),
		],
	});
});
after(() => page?.close());

const evaluate = <T>(expression: string) => page.browser.evaluate<T>(expression);
/** The words of a row's opener, those of what is under it left out. */
const words = (name: string) => evaluate<string>(`document.querySelector('${opener(name)}').textContent`);

it("says how many failed under the answer, at the card's foot and in the rows alike", { skip }, async () => {
	assert.deepEqual(await evaluate(`[...document.querySelectorAll('${COUNTS}')].map((one) => one.textContent)`), [
		"29",
		"4 failed",
	]);
	await page.browser.click(COUNTS);
	await page.browser.settled("[aria-label='What this turn did']");
	await page.browser.wait(`document.querySelector('${row("Stopped")}')`);
	assert.equal(await page.browser.text("[role=group] [aria-pressed=true]"), "29 tool calls, 4 failed");
	assert.match(
		await words("Nested"),
		/script, 11 tool calls, 2 failed\d+ ms$|script, 11 tool calls, 2 failed[\d.]+ s$/,
	);
	assert.match(await words("echo said; exit 4"), /Failed/);
	assert.match(await words("Thrown"), /script, 1 tool callFailed/);
	assert.doesNotMatch(await words("Stopped"), /failed/i);
	assert.doesNotMatch(await words("bash ×2"), /failed/i);
	// Nothing is opened by the count of all calls.
	assert.equal(await evaluate("document.querySelectorAll('[data-review-body] [data-open]').length"), 0);
});

it("has the failed count of a script whole on a phone, in the red of the one under the answer", { skip }, async () => {
	const [cut, red] = await evaluate<[boolean, boolean]>(`(() => {
		const part = document.querySelector('${opener("Nested")} small > :last-child');
		const line = part.parentElement.getBoundingClientRect();
		const like = document.querySelector('${FAILED} span');
		return [part.textContent !== "2 failed" || part.scrollWidth > part.clientWidth ||
			part.getBoundingClientRect().right > line.right + 1, getComputedStyle(part).color === getComputedStyle(like).color];
	})()`);
	assert.deepEqual([cut, red], [false, true]);
});

it("opens the first that failed and brings it into view, from the count of the failed", { skip }, async () => {
	const inView = `(() => {
		const rows = [...document.querySelectorAll('[data-review-body] [data-open]')];
		if (rows.length !== 2 || !rows[0].contains(rows[1])) return false;
		const line = rows[1].querySelector("button[aria-expanded]");
		const { left, top, height } = line.getBoundingClientRect();
		return line.contains(document.elementFromPoint(left + 60, top + height / 2));
	})()`;
	const close = async () => {
		await page.browser.click("[role=dialog] button[aria-label=Close]");
		await page.browser.wait("document.querySelector('[data-review-body]') === null");
	};
	// The card is over the answer here, so it is closed first.
	await close();
	await page.browser.click(FAILED);
	await page.browser.wait(inView);
	const text = await page.browser.text("[data-review-body] [data-open] [data-open]");
	assert.match(text, /ls none\.txt[\s\S]*Failed[\s\S]*exited with code [12]/);
	await close();
	// The count of all leads nowhere, and the other one does in a card already open.
	await evaluate(`document.querySelector('${COUNTS}').click()`);
	await page.browser.wait(`document.querySelector('${row("Stopped")}')`);
	assert.equal(await evaluate("document.querySelectorAll('[data-review-body] [data-open]').length"), 0);
	await evaluate(`document.querySelector('${FAILED}').click()`);
	await page.browser.wait(inView);
	await evaluate(`document.querySelector('${FAILED}').click()`);
	await page.browser.wait("document.querySelector('[data-review-body]') === null");
	await evaluate(`document.querySelector('${COUNTS}').click()`);
	await page.browser.wait(`document.querySelector('${row("Stopped")}')`);
});

it("marks a call that was stopped as such, not in red", { skip }, async () => {
	await page.browser.click(opener("Stopped"));
	const part = `[...document.querySelectorAll('${row("Stopped")} span')].find((one) => one.textContent === "Cancelled")`;
	await page.browser.wait(`${part} !== undefined`);
	const same = `getComputedStyle(${part}).color === getComputedStyle(document.querySelector('${FAILED} span')).color`;
	assert.equal(await evaluate(same), false);
});
