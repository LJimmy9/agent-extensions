import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { checkInTimer } from "../job.ts";

const TIMES = "BACKGROUND_BASH_CHECK_INS";
afterEach(() => void delete process.env[TIMES]);

it("a check-in comes once, also when its timer fires a millisecond early", () => {
	process.env[TIMES] = "2,60";
	for (const early of [0, 1]) {
		const startedAt = 1_000;
		let now = startedAt;
		let armed: { come: () => void; at: number } | undefined;
		const runtime = {
			now: () => now,
			setTimer: (come: () => void, ms: number) => {
				armed = { come, at: now + ms };
				return () => {
					armed = undefined;
				};
			},
			report: assert.ifError,
		};
		const came: number[] = [];
		const timer = checkInTimer(startedAt, runtime as unknown as Parameters<typeof checkInTimer>[1], async () => {
			came.push(now - startedAt);
		});
		const fire = () => {
			const { come, at } = armed!;
			now = at - early;
			come();
		};
		fire();
		fire();
		// One an agent asked for, then the list again.
		timer.at(startedAt + 70_000);
		fire();
		fire();
		assert.deepEqual(
			came.map((time) => time + early),
			[2_000, 60_000, 70_000, 130_000 - early],
		);
		timer.end();
		assert.equal(armed, undefined);
	}
});
