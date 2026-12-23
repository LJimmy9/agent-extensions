// The swipe's two rules: where a touch is going, and whether its release opens.

import assert from "node:assert/strict";
import { test } from "node:test";
import { direction, opens } from "../gesture.ts";

test("only a mostly upward start is the swipe's", () => {
	assert.equal(direction(2, 3), "unknown");
	assert.equal(direction(0, 10), "up");
	assert.equal(direction(-6, 10), "up");
	assert.equal(direction(10, 10), "other");
	assert.equal(direction(10, 0), "other");
	assert.equal(direction(0, -10), "other");
});

test("a long enough drag or a flick opens; a short, sideways or taken-back one doesn't", () => {
	assert.equal(opens(0, 56, 0), true);
	assert.equal(opens(0, 55, 0), false);
	assert.equal(opens(0, 30, 0.5), true);
	assert.equal(opens(0, 20, 2), false);
	assert.equal(opens(80, 60, 1), false);
	assert.equal(opens(0, 120, -0.5), false);
});
