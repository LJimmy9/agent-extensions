// A lost connection is told apart from Pi's own refusal.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ChordError } from "@earendil-works/pi-roam/v1";
import { isLoss, noticingLoss } from "../loss.ts";

const closed = new ChordError({ code: "unavailable", message: "the link closed" });
const busy = new ChordError({ code: "unavailable", reason: "busy", message: "busy" });

test("only a failed connection is a loss", () => {
	assert.equal(isLoss(closed), true);
	assert.equal(isLoss(busy), false);
	assert.equal(isLoss(new Error("the link closed")), false);
});

test("the failure goes on, and a loss is told before", async () => {
	const answer = { lost: false };
	await assert.rejects(noticingLoss(Promise.reject(busy), answer));
	assert.equal(answer.lost, false);
	assert.equal(await noticingLoss(Promise.resolve("done"), answer), "done");
	assert.equal(answer.lost, false);
	await assert.rejects(noticingLoss(Promise.reject(closed), answer));
	assert.equal(answer.lost, true);
});
