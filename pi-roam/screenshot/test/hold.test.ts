// Which drafts a waiting picture may not hold: a command goes at once, exactly where its owner takes it as one.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { canSend, goesAlone, pressAgain } from "../hold.ts";

const mention = { kind: "mention", id: "1", label: "a.ts", type: "file", subject: {} };
const paste = (text: string) => ({ kind: "paste", id: "2", label: "9 lines", text });
const upload = { kind: "upload", id: "3", label: "a.png" };
const quote = { kind: "quote", id: "4", label: "Hi", text: "Hi" };

const CLEARS = [
	["/clear"],
	["/Clear"],
	["/CLEAR"],
	[" /clear \n"],
	["\u00a0/cLear"],
	["/cl", "ear"],
	[paste("/clear")],
];
const CLEARS_NOT = [
	["/clear it"],
	["/clearing"],
	["clear"],
	["/ clear"],
	["/clear", mention],
	["/clear", upload],
	["/clear", quote],
];

it("lets an empty draft and /clear go as plugins/clear reads it, in a session or not", () => {
	for (const value of [[], [""], [" \n"], ...CLEARS])
		assert.deepEqual([goesAlone(value, true), goesAlone(value, false)], [true, true], JSON.stringify(value));
	for (const value of CLEARS_NOT) assert.equal(goesAlone(value, true), false, JSON.stringify(value));
});

const clear = new URL("../../clear/clear-command.ts", import.meta.url);
it("agrees with plugins/clear itself", { skip: !existsSync(clear) }, async () => {
	const { clearAsked } = await import(clear.href);
	// Its parts: a paste is its text, a chip an object.
	const parts = (value: readonly unknown[]) =>
		value.map((segment) =>
			segment === mention || segment === upload || segment === quote
				? segment
				: typeof segment === "string"
					? segment
					: "/clear",
		);
	for (const value of [...CLEARS, ...CLEARS_NOT])
		assert.equal(goesAlone(value, true), clearAsked(parts(value)), JSON.stringify(value));
});

it("lets /compact go as Pi reads it, in a session only", () => {
	for (const value of [
		["/compact"],
		["/compact "],
		["/compact keep\nnames"],
		["/compact about ", mention],
		["/compact", quote],
		["/compact ", upload],
	]) {
		assert.equal(goesAlone(value, true), true, JSON.stringify(value));
		assert.equal(goesAlone(value, false), false, JSON.stringify(value));
	}
	for (const value of [
		["/Compact"],
		[" /compact"],
		["/compactness"],
		["/compact", mention],
		[mention, "/compact"],
		[quote, "/compact"],
	])
		assert.equal(goesAlone(value, true), false, JSON.stringify(value));
});

it("holds a message", () => {
	for (const value of [["Look"], [mention], [upload], [quote]])
		assert.equal(goesAlone(value, true), false, JSON.stringify(value));
});

it("sends by the box's own field, not by another plugin's in the same box", () => {
	const pressed: string[] = [];
	/** What of a page's element these read: the first field in the box, and the Send in it. */
	const part = (found: Record<string, unknown>) =>
		({
			querySelector: (what: string) => Object.entries(found).find(([mark]) => what.startsWith(mark))?.[1] ?? null,
		}) as unknown as Element;
	const send = (name: string) => ({ click: () => pressed.push(name) });
	const own = part({ "[data-composer-send]": send("own") });
	const box = part({ "[data-composer-field]": own, "[data-composer-send]": send("card") });
	pressAgain(box, { kind: "send" });
	assert.deepEqual(pressed, ["own"]);
	const empty = part({ "[data-composer-field]": part({}), "[data-composer-send]": send("card") });
	assert.equal(canSend(empty), false);
});
