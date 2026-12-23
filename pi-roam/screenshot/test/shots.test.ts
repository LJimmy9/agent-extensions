// A picture is its conversation's: whichever camera shows for it finds it, and a send that waits, until it is taken.

import assert from "node:assert/strict";
import { it } from "node:test";
import { pictureFile } from "../file.ts";
import { endShot, holdPress, type Outcome, shoot, shotOf, show, watchShots } from "../shots.ts";

const file = new File([], "a");
/** A picture that is ready when told. */
function later() {
	const made = Promise.withResolvers<Outcome>();
	const ready = async (outcome: Outcome) => {
		made.resolve(outcome);
		await made.promise;
	};
	return { make: () => made.promise, ready };
}

it("goes on while its box is drawn anew, with the send that waits", async () => {
	const { make, ready } = later();
	const before = show("one");
	shoot("one", make);
	holdPress("one", { kind: "send" });
	before();
	const now = show("one");
	assert.deepEqual(shotOf("one")?.press, { kind: "send" });
	await ready({ file });
	assert.deepEqual([shotOf("one")?.press, shotOf("one")?.outcome], [{ kind: "send" }, { file }]);
	endShot("one");
	assert.equal(shotOf("one"), undefined);
	now();
});

it("sends nothing behind one's back, and waits for its box", async () => {
	const { make, ready } = later();
	const here = show("two");
	shoot("two", make);
	holdPress("two", { kind: "send" });
	here();
	await ready({ file });
	const shot = shotOf("two");
	assert.deepEqual([shot?.press, shot?.unsent, shot?.outcome], [undefined, true, { file }]);
	endShot("two");
});

it("is one at a time per box, others apart, and given up without a trace", async () => {
	const first = later();
	shoot("three", first.make);
	shoot("three", () => assert.fail("one is being made"));
	assert.equal(shotOf("four"), undefined);
	const { over } = shotOf("three") ?? assert.fail();
	endShot("three");
	assert.equal(over.signal.aborted, true);
	shoot("three", later().make);
	let changes = 0;
	const watched = watchShots(() => changes++);
	await first.ready({ file });
	assert.deepEqual([shotOf("three")?.outcome, changes], [undefined, 0]);
	watched();
	endShot("three");
});

it("names a picture by when it was taken", () => {
	const { name, type } = pictureFile(new Blob([]), new Date(2026, 0, 2, 3, 4, 5));
	assert.deepEqual([name, type], ["pi-screenshot-2026-01-02-030405.png", "image/png"]);
});
