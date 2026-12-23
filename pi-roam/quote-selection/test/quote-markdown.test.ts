// Several quotes put one after another at a draft's end: each a quote of its own, in order, after what was written.

import assert from "node:assert/strict";
import { test } from "node:test";
import { blockquote, gapAfter } from "../quote-markdown.ts";

const file = { kind: "mention", id: "a", label: "a.ts" };

/** A draft of `start` with `quotes` added as the plugin adds them behind Changes. */
function collect(start: readonly unknown[], quotes: readonly string[]): string {
	const draft = [...start];
	for (const quote of quotes) draft.push(`${gapAfter(draft)}${blockquote(quote)}\n\n`);
	return draft.join("");
}

test("quotes collected in an empty draft stand in order, a blank line between them", () => {
	assert.equal(collect([], ["one", "two\nlines", "three"]), "> one\n\n> two\n> lines\n\n> three\n\n");
});

test("quotes go after what was written, on a paragraph of their own", () => {
	assert.equal(collect(["mine"], ["one", "two"]), "mine\n\n> one\n\n> two\n\n");
	assert.equal(collect(["mine\n"], ["one"]), "mine\n\n> one\n\n");
	assert.equal(collect(["mine\n\n\n"], ["one"]), "mine\n\n\n> one\n\n");
	assert.equal(collect(["mine", " \n"], ["one"]), "mine \n\n> one\n\n");
});

test("a draft that ends with a file or a mention parts from the quote too", () => {
	assert.equal(gapAfter([file]), "\n\n");
	assert.equal(gapAfter(["see ", file, " "]), "\n\n");
	assert.equal(gapAfter([file, "\n\n"]), "");
});

test("blanks alone are no draft to part from", () => {
	assert.equal(gapAfter([]), "");
	assert.equal(gapAfter(["", "  "]), "");
});
