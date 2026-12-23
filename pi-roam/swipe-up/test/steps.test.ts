// A deleted session: the steps of the history that show it are passed, and an unsent message to it is noticed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Gone, keepsDraft, placeOfGone, stepPast } from "../steps.ts";

const gone: Gone = [["chat", "shop"]];

test("an address shows a deleted session by its id alone, whatever tab it names", () => {
	assert.equal(placeOfGone("/w/pi/shop/chat", gone), "shop");
	assert.equal(placeOfGone("/w/pi/shop/chat/-/~side/pi.files.file/x", gone), "shop");
	assert.equal(placeOfGone("/at/w/chat", gone), "shop");
	assert.equal(placeOfGone("/w/pi/shop", gone), undefined);
	assert.equal(placeOfGone("/w/pi/shop/chat2", gone), undefined);
});

test("the way goes on past every step of a deleted session, both ways, and ends where none is left", () => {
	const shows = (step: string) => step.startsWith("chat");
	const steps = ["home", "chat", "chat/file", "shop", "chat/again", "other"];
	assert.equal(stepPast(steps, 2, -1, shows), "home");
	assert.equal(stepPast(steps, 4, -1, shows), "shop");
	assert.equal(stepPast(steps, 4, 1, shows), "other");
	assert.equal(stepPast(["chat", "chat/file", "shop"], 1, -1, shows), undefined);
	assert.equal(stepPast(["shop", "chat"], 1, 1, shows), undefined);
});

test("an unsent message counts with words or a chip, in any conversation of that session only", () => {
	const at = (session: string) => `pi.page-slot:me:pi.transcript.draft:me:${session}/1`;
	const keeps = (name: string, record: string) => keepsDraft([[name, record]], "chat");
	assert.equal(keeps(at("chat"), '{"version":1,"value":["half a message"]}'), true);
	assert.equal(keeps(at("chat"), '{"version":1,"value":[{"type":"file"}]}'), true);
	assert.equal(keeps(at("chat"), '{"version":1,"value":["  "]}'), false);
	assert.equal(keeps(at("chat"), '{"version":1,"value":[]}'), false);
	assert.equal(keeps(at("other"), '{"version":1,"value":["words"]}'), false);
	assert.equal(keeps("pi.page-slot:me:else:me:chat/1", '{"value":["words"]}'), false);
	assert.equal(keeps(at("chat"), "no record"), false);
	assert.equal(keeps(at("chat"), "null"), false);
});
