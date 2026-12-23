// Which files show as pictures and models, and how large a picture is drawn.

import assert from "node:assert/strict";
import { it } from "node:test";
import { isModel, isPicture, stepped } from "../look.ts";

it("tells pictures and models by their names, an SVG as neither", () => {
	assert.deepEqual(["a/b.PNG", "x.jpeg", "x.ico", "x.svg", ".png", "png"].map(isPicture), [
		true,
		true,
		true,
		false,
		false,
		false,
	]);
	assert.deepEqual(["a.glb", "a.STL", "a.png"].map(isModel), [true, true, false]);
});

it("enlarges a small picture by whole steps of the screen's pixels, and makes a large one fit", () => {
	const room = { width: 340, height: 300 };
	assert.deepEqual(stepped({ width: 48, height: 48 }, room, 1), { width: 288, height: 288, sharp: true });
	assert.deepEqual(stepped({ width: 32, height: 64 }, room, 2), { width: 144, height: 288, sharp: true });
	// 2.625 pixels of the screen for each of the page's.
	const { width } = stepped({ width: 32, height: 32 }, room, 2.625);
	assert.equal((width * 2.625) / 32, 24);
	assert.deepEqual(stepped({ width: 680, height: 400 }, room, 2), { width: 340, height: 200, sharp: false });
	assert.deepEqual(stepped({ width: 330, height: 290 }, room, 1), { width: 330, height: 290, sharp: false });
});
