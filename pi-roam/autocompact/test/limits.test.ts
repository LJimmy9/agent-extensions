// The numbers: where Pi compacts with the limits given, by window.

import assert from "node:assert/strict";
import { it } from "node:test";
import { COMPACT_AT, limitsFor, overridesOf, WAITS_AFTER } from "../limits.ts";

/** Pi's defaults (`DEFAULT_COMPACTION_POLICY` of pi-durable). */
const PI = { reserveTokens: 16_384, backgroundTokens: 32_768 };

/** Where Pi starts a summary beside the work, and where it waits for it (`thresholdCompaction` of pi-durable). */
function compactsAt(window: number) {
	const { reserveTokens, backgroundTokens } = limitsFor(window) ?? PI;
	const waits = window - reserveTokens;
	return { starts: waits - backgroundTokens, waits };
}

it("starts at the limit on every larger window and waits a little above it", () => {
	for (const window of [262_144, 272_000, 500_000, 524_288, 1_000_000, 1_050_000, 4_194_304])
		assert.deepEqual(compactsAt(window), { starts: 200_000, waits: 232_768 }, String(window));
	assert.deepEqual(limitsFor(272_000), { reserveTokens: 39_232, backgroundTokens: 32_768 });
	assert.deepEqual(limitsFor(1_000_000), { reserveTokens: 767_232, backgroundTokens: 32_768 });
});

it("leaves smaller windows to Pi, which compacts them earlier", () => {
	for (const window of [128_000, 200_000]) assert.equal(limitsFor(window), undefined, String(window));
	assert.deepEqual(compactsAt(128_000), { starts: 78_848, waits: 111_616 });
	assert.deepEqual(compactsAt(200_000), { starts: 150_848, waits: 183_616 });
});

it("has no jump where its own limits begin, and never leaves less room than Pi does", () => {
	const edge = COMPACT_AT + WAITS_AFTER + PI.reserveTokens;
	assert.equal(limitsFor(edge), undefined);
	assert.deepEqual(compactsAt(edge), { starts: 200_000, waits: 232_768 });
	assert.deepEqual(limitsFor(edge + 1), { reserveTokens: PI.reserveTokens + 1, backgroundTokens: WAITS_AFTER });
});

it("leaves a window that isn't known to Pi", () => {
	for (const window of [0, -1, Number.NaN]) assert.equal(limitsFor(window), undefined);
});

it("keys each model by its provider's id and its own, a model id with a slash too", () => {
	const listed = new Map([
		[
			"provider-a",
			[
				{ model: "large", contextWindow: 1_000_000 },
				{ model: "small", contextWindow: 200_000 },
			],
		],
		["provider-b", [{ model: "maker/large", contextWindow: 262_144 }]],
	]);
	assert.deepEqual(overridesOf(listed), {
		"provider-a/large": { reserveTokens: 767_232, backgroundTokens: 32_768 },
		"provider-b/maker/large": { reserveTokens: 29_376, backgroundTokens: 32_768 },
	});
});
