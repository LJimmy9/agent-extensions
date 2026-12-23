// What git says of two trees read into files.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import type { Context } from "@earendil-works/pi-roam/v1";
import { changesSince, dropSnapshot, readChanges, type SnapshotEnv, takeSnapshot } from "../snapshot.ts";

const patch = (path: string, body: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${body}`;

it("gives each file its own patch and counts, a renamed one its old name", () => {
	const names = "M\0a.ts\0R100\0old.ts\0new.ts\0D\0gone.ts\0";
	const text =
		patch("a.ts", "@@ -1,2 +1,2 @@\n-one\n+diff --git a/x b/x\n --- kept\n") +
		"diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n" +
		patch("gone.ts", "@@ -1,2 +0,0 @@\n---- a rule\n-last\n");
	const files = readChanges(names, text);
	assert.deepEqual(
		files.map(({ path, previous, status, added, removed }) => [path, previous, status, added, removed]),
		[
			["a.ts", null, "modified", 1, 1],
			["new.ts", "old.ts", "renamed", 0, 0],
			["gone.ts", null, "deleted", 0, 2],
		],
	);
	assert.ok(files.every(({ patch, cut }) => patch.startsWith("diff --git ") && !cut));
});

it("keeps the counts of a file too long to keep", () => {
	const [file] = readChanges("A\0big\0", patch("big", `@@ -0,0 +1,50000 @@\n${"+some words\n".repeat(50_000)}`));
	assert.deepEqual([file?.added, file?.patch, file?.cut], [50_000, "", true]);
});

/** Handed on only: `env` needs none. */
const context = {} as Context;

/** An environment on this machine, as far as a snapshot needs one. */
const env = {
	exec: async (command: readonly string[], options: Parameters<SnapshotEnv["exec"]>[1]) => {
		const { cwd, env, onOutput } = options!;
		const { status, stdout } = spawnSync(command[0]!, command.slice(1), {
			cwd: cwd!,
			env: { ...process.env, ...env },
			encoding: "utf8",
		});
		onOutput?.(stdout, context, { stream: "stdout" } as never);
		return { ok: true, value: { exitCode: status } };
	},
	createTempDir: async (prefix: string) => ({ ok: true, value: mkdtempSync(join(tmpdir(), prefix)) }),
	createDir: async (path: string) => ({ ok: true, value: mkdirSync(path, { recursive: true }) }),
	remove: async (path: string) => ({ ok: true, value: rmSync(path, { recursive: true, force: true }) }),
} as unknown as SnapshotEnv;

it("runs no program that the repository names", async (t) => {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-test-")));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const root = join(folder, "repository");
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	mkdirSync(root);
	git("init", "-q");
	for (const name of ["a.txt", "b.txt"]) writeFileSync(join(root, name), `${name}\n`);
	git("add", ".");
	git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "first");
	// A program for each, that says it ran.
	const ran = (name: string) => join(folder, `${name} ran`);
	const program = (name: string, path = join(folder, name)) => {
		writeFileSync(path, `#!/bin/sh\ntouch "${ran(name)}"\n`, { mode: 0o755 });
		return path;
	};
	program("hook", join(root, ".git/hooks/post-index-change"));
	git("config", "core.fsmonitor", program("watcher"));
	// An object that is not there, and a program to fetch it with.
	const blob = git("rev-parse", ":b.txt");
	git("-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "update-index", "--assume-unchanged", "b.txt");
	const config = { "extensions.partialClone": "origin", "remote.origin.promisor": "true", "remote.origin.url": root };
	for (const [key, value] of Object.entries(config)) git("config", key, value);
	git("config", "core.repositoryFormatVersion", "1");
	git("config", "remote.origin.uploadpack", `"${program("fetcher")}"`);

	const names = ["hook", "watcher", "fetcher"];
	for (const name of names) rmSync(ran(name), { force: true });
	const before = await takeSnapshot(env, root, context);
	assert.ok(before);
	writeFileSync(join(root, "a.txt"), "other\n");
	const since = await changesSince(env, before, context);
	assert.deepEqual(
		since?.files.map(({ path, status, added, removed }) => [path, status, added, removed]),
		[["a.txt", "modified", 1, 1]],
	);
	rmSync(join(root, ".git/objects", blob.slice(0, 2), blob.slice(2)));
	writeFileSync(join(root, "a.txt"), "another\n");
	await changesSince(env, before, context);
	await dropSnapshot(env, before, context);
	assert.deepEqual(
		names.filter((name) => existsSync(ran(name))),
		[],
	);
});

it("tries again when a file goes while git reads the folder", async (t) => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-test-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
	git("init", "-q");
	const before = await takeSnapshot(env, root, context);
	assert.ok(before);
	// Reading the first file takes the last away.
	git("config", "filter.taking.clean", "rm -f z.txt; cat");
	writeFileSync(join(root, ".git/info/attributes"), "a.txt filter=taking\n");
	for (const name of ["a.txt", "z.txt"]) writeFileSync(join(root, name), `${name}\n`);
	const since = await changesSince(env, before, context);
	await dropSnapshot(env, before, context);
	assert.deepEqual(
		since?.files.map(({ path }) => path),
		["a.txt"],
	);
});
