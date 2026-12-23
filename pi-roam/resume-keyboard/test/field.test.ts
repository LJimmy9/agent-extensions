// The caret of an editor that draws its text anew, on stand-in nodes.

import assert from "node:assert/strict";
import { it } from "node:test";
import { caretOf } from "../field.ts";

type StandIn = { textContent: string; childNodes: StandIn[]; parentNode?: StandIn };

function node(text: string, childNodes: StandIn[] = []): StandIn {
	const own: StandIn = { textContent: childNodes.map((child) => child.textContent).join("") || text, childNodes };
	for (const child of childNodes) child.parentNode = own;
	return own;
}

/** An editor holding `lines`, the caret in the last one; it can draw other lines, and tell the caret. */
function editor(lines: string[], offset: number) {
	const field = Object.assign(
		node(
			"",
			lines.map((line) => node(line)),
		),
		{ localName: "div", contains: () => true },
	);
	const selection = {
		focusNode: field.childNodes.at(-1) as StandIn,
		focusOffset: offset,
		isCollapsed: true,
		collapse(to: StandIn, at: number) {
			selection.focusNode = to;
			selection.focusOffset = at;
		},
	};
	Object.defineProperty(globalThis, "document", { value: { getSelection: () => selection }, configurable: true });
	const draw = (next: string[]) => {
		Object.assign(
			field,
			node(
				"",
				next.map((line) => node(line)),
			),
		);
		for (const child of field.childNodes) child.parentNode = field;
		selection.collapse(field, 0);
	};
	const caret = () => [selection.focusNode.textContent, selection.focusOffset];
	return { field: field as unknown as HTMLElement, draw, caret };
}

it("goes back to its place in a text drawn anew", () => {
	const { field, draw, caret } = editor(["one", "two three"], 3);
	const restore = caretOf(field);
	draw(["one", "two three"]);
	restore();
	assert.deepEqual(caret(), ["two three", 3]);
});

it("stays where the tap put it in a text that changed", () => {
	const { field, draw, caret } = editor(["one", "two three"], 3);
	const restore = caretOf(field);
	draw(["one", "two three", "a file"]);
	restore();
	assert.deepEqual(caret(), ["onetwo threea file", 0]);
});
