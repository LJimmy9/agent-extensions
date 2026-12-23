// Files compared without git: what is kept of one, and how its patch is written.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { patchOf } from "../line-diff.ts";
import { parsePatch } from "../patch.ts";
import { changeOf, heldAt, pathFrom, realPath, writtenBy } from "../touched.ts";

const folderFor = (t: { after: (done: () => void) => void }) => {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-test-")));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	return folder;
};

it("writes a patch that git applies, whatever changed", (t) => {
	const folder = folderFor(t);
	// Texts of few different lines, so they share much, in an order that is the same at every run.
	let seed = 7;
	const next = (below: number) => {
		seed = (seed * 48271) % 2147483647;
		return seed % below;
	};
	const text = () => {
		const lines = Array.from({ length: 1 + next(40) }, () => `${next(5)}\n`).join("");
		return next(3) === 0 ? lines.slice(0, -1) : lines;
	};
	for (let round = 0; round < 100; round++) {
		const [was, is] = [text(), text()];
		if (was === is) continue;
		writeFileSync(join(folder, "a.txt"), was);
		const { patch, added, removed } = patchOf("a.txt", was, is);
		execFileSync("git", ["apply", "-"], { cwd: folder, input: patch });
		assert.equal(execFileSync("cat", ["a.txt"], { cwd: folder, encoding: "utf8" }), is);
		const { rows } = parsePatch(patch);
		const count = (change: string) => rows.filter((row) => row.kind === "line" && row.change === change).length;
		assert.deepEqual([count("add"), count("remove")], [added, removed]);
	}
});

it("finds two far edits of a long file, and gives up on the shortest patch where nearly all changed", () => {
	const lines = Array.from({ length: 50_000 }, (_, at) => `line ${at}\n`);
	const edited = lines.with(3, "one\n").with(49_000, "two\n");
	const { patch, added, removed } = patchOf("a", lines.join(""), edited.join(""));
	assert.deepEqual([added, removed, patch.match(/^@@/gm)?.length], [2, 2, 2]);
	const other = lines.map((line) => `other ${line}`);
	assert.equal(patchOf("a", lines.join(""), other.join("")).added, 50_000);
});

it("tells a new, a deleted, a binary and a long file, and one that is as before", async (t) => {
	const folder = folderFor(t);
	const env = new NodeExecutionEnv({ cwd: folder });
	const held = async (content?: string | Uint8Array, max = 100) => {
		rmSync(join(folder, "a"), { force: true });
		if (content !== undefined) writeFileSync(join(folder, "a"), content);
		return (await heldAt(env, join(folder, "a"), max, context))!;
	};
	const [nothing, text, binary] = [await held(), await held("one\n"), await held(new Uint8Array([1, 0, 2]))];
	const long = await held("x".repeat(101));
	const change = (was: typeof text, is: typeof text) => {
		const file = changeOf("a", was, is);
		return file && [file.status, file.added, file.removed, file.cut, parsePatch(file.patch).notes[0]?.kind];
	};
	assert.deepEqual(change(nothing, text), ["added", 1, 0, false, "new"]);
	assert.deepEqual(change(text, nothing), ["deleted", 0, 1, false, "deleted"]);
	assert.deepEqual(change(text, binary), ["modified", 0, 0, false, "binary"]);
	assert.deepEqual(change(long, text), ["modified", 0, 0, true, undefined]);
	for (const as of [nothing, text, binary, long]) assert.equal(change(as, as), undefined);
	assert.equal(await heldAt(env, folder, 100, context), undefined);
});

it("knows a file by its real path, before it is there too", async (t) => {
	const folder = folderFor(t);
	const env = new NodeExecutionEnv({ cwd: folder });
	mkdirSync(join(folder, "real"));
	symlinkSync(join(folder, "real"), join(folder, "link"));
	assert.equal(await realPath(env, "link/new/a.txt", context), join(folder, "real/new/a.txt"));
	assert.equal(pathFrom(folder, join(folder, "real/a.txt")), "real/a.txt");
	assert.equal(pathFrom(folder, `${folder}-other/a.txt`), `${folder}-other/a.txt`);
	assert.equal(pathFrom("C:/work", "C:\\work\\src\\a.ts"), "src/a.ts");
});

it("takes the path of an edit and a write alone", () => {
	assert.equal(writtenBy({ name: "edit", arguments: { path: "a" } }), "a");
	assert.equal(writtenBy({ name: "write", arguments: { path: "b", content: "" } }), "b");
	assert.equal(writtenBy({ name: "read", arguments: { path: "a" } }), undefined);
	assert.equal(writtenBy({ name: "write", arguments: {} }), undefined);
});
