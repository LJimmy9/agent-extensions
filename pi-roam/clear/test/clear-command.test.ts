// Which messages are the command: `/clear` alone, spaces around it allowed.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { clearAsked } from "../clear-command.ts";

it("is `/clear` alone, also with spaces around it and in any capitals", () => {
	for (const text of ["/clear", "/clear ", "  /clear\n", "\t/clear\n\n", "/Clear", "/CLEAR "])
		assert.equal(clearAsked([text]), true, text);
	assert.equal(clearAsked(["/cl", "ear "]), true);
});

it("is an ordinary message with anything beside it", () => {
	for (const text of [
		"",
		"/clear the table",
		"/clearer",
		"clear",
		"please /clear",
		"/ clear",
		"/Clear the table",
		"/clear /clear",
	])
		assert.equal(clearAsked([text]), false, text);
	// Only its shape matters here: a part that is no text.
	const file = { type: "pi.files.file", subject: {}, label: "note.txt" } as unknown as SendPart;
	assert.equal(clearAsked(["/clear ", file]), false);
});
