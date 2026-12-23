// What a look through a folder sees and leaves out, where it stops, and what differs between two.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { differences, keepLook, keptLook, type Look, lookThrough, passes, TIME_MAX } from "../folder-look.ts";

let folder: string;
let env: NodeExecutionEnv;
beforeEach(() => {
	folder = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-test-")));
	env = new NodeExecutionEnv({ cwd: folder });
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const put = (path: string, text = "x") => {
	mkdirSync(join(folder, path, ".."), { recursive: true });
	writeFileSync(join(folder, path), text);
};
const look = async () => {
	const found = await lookThrough(env, folder, context);
	assert.ok(typeof found !== "string", `looked through, not ${String(found)}`);
	return found;
};

it("sees all files but those of tools, and follows no link", async () => {
	for (const path of ["a.png", ".env", "one/two/b.txt", ".git/HEAD", "one/node_modules/c.js", "__pycache__/d.pyc"])
		put(path);
	put("turn-review-Ab12_z/look.json");
	put(".DS_Store");
	symlinkSync("/", join(folder, "root"));
	assert.deepEqual([...(await look()).files.keys()].sort(), [".env", "a.png", "one/two/b.txt"]);
});

it("tells new, changed and deleted files, also from a look kept on disk", async () => {
	for (const path of ["same", "longer", "later", "gone"]) put(path);
	const kept = await keepLook(env, await look(), context);
	put("longer", "xx");
	utimesSync(join(folder, "later"), new Date(), new Date(Date.now() + 5000));
	rmSync(join(folder, "gone"));
	put("sub/new");
	const was = await keptLook(env, kept!, context);
	assert.deepEqual(
		differences(was!, await look()).map(({ path, status }) => [path, status]),
		[
			["gone", "deleted"],
			["later", "modified"],
			["longer", "modified"],
			["sub/new", "added"],
		],
	);
	rmSync(kept!, { recursive: true });
	assert.equal(await keptLook(env, kept!, context), undefined);
});

it("takes nothing in a folder it could not read for new or deleted", () => {
	const of = (unread: string[], ...paths: string[]): Look => ({
		files: new Map(paths.map((path) => [path, "1 1"])),
		unread,
	});
	assert.deepEqual(differences(of([], "in/a", "b"), of(["in"], "b")), []);
	assert.deepEqual(differences(of(["in"], "b"), of([], "in/a", "b")), []);
});

it("stops at too many files and when it takes too long", async () => {
	for (let at = 0; at < 20; at++) put(`${at}/file`);
	assert.equal(await lookThrough(env, folder, context, { entries: 30, ms: TIME_MAX }), "entries");
	assert.equal(typeof (await lookThrough(env, folder, context, { entries: 40, ms: TIME_MAX })), "object");
	assert.equal(await lookThrough(env, folder, context, { entries: 40, ms: 0 }), "time");
	assert.equal(await lookThrough(env, join(folder, "none"), context), "unreadable");
});

it("never looks through a home folder, or one that holds one", async () => {
	for (const wide of [
		"/",
		"/home",
		"/home/someone",
		"/Users/someone",
		"/root",
		"C:\\",
		"C:\\Users\\some one",
		homedir(),
	])
		assert.equal(await lookThrough(env, wide, context), "home", wide);
});

it("knows what a look at a folder has of another", () => {
	assert.equal(passes("/a", "/a/b/c"), true);
	assert.equal(passes("/a", "/a"), true);
	assert.equal(passes("/a", "/ab"), false);
	assert.equal(passes("/a", "/a/node_modules/b"), false);
});
