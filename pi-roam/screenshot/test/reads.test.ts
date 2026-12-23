import assert from "node:assert/strict";
import { it } from "node:test";
import { Reads } from "../reads.ts";

const never = () => new Promise<string | undefined>(() => {});
const on = () => new AbortController();

it("reads once, and again what failed", async () => {
	const reads = new Reads();
	let asked = 0;
	const read = async () => (++asked === 1 ? undefined : "text");
	assert.equal(await reads.get("a", on().signal, read), undefined);
	assert.equal(await reads.get("a", on().signal, read), "text");
	assert.equal(await reads.get("a", on().signal, read), "text");
	assert.equal(asked, 2);
});

it("asks again for what another left unanswered, once one gave up waiting", async () => {
	const reads = new Reads();
	void reads.get("a", on().signal, never);
	const waiting = on();
	void reads.get("a", waiting.signal, () => assert.fail("asked already"));
	waiting.abort();
	assert.equal(await reads.get("a", on().signal, async () => "text"), "text");
});
