import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { workedByFinger } from "../touch.ts";

/** A device whose browser tells of a finger (`coarse`) or of something finer as its main pointer. */
function device(coarse: boolean): void {
	Object.assign(globalThis, { matchMedia: () => ({ matches: coarse }) });
}

afterEach(() => {
	Reflect.deleteProperty(globalThis, "matchMedia");
});

test("words a finger selected get a finger's card where the phone tells of a finer pointer", () => {
	device(false);
	assert.equal(workedByFinger(true), true);
	assert.equal(workedByFinger(false), false);
});

test("a device worked by touch gets it always", () => {
	device(true);
	assert.equal(workedByFinger(false), true);
});
