// What git says of two trees read into files.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	realpathSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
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

/** Has `text` for all of the user's configuration of git while the case runs, in a file in the repository's `.git`. */
function usersConfig(t: TestContext, root: string, text: string): void {
	const path = join(root, ".git/users-config");
	writeFileSync(path, text);
	const was = { ...process.env };
	Object.assign(process.env, { GIT_CONFIG_GLOBAL: path, GIT_CONFIG_SYSTEM: "/dev/null" });
	t.after(() => {
		for (const name of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"])
			if (was[name] === undefined) delete process.env[name];
			else process.env[name] = was[name];
	});
}

/** A repository `root` with `files` committed, beside a folder for what else a case needs. */
function repository(t: TestContext, files: Record<string, string>) {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-test-")));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const make = (root: string, files: Record<string, string>) => {
		mkdirSync(root, { recursive: true });
		const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
		const write = (name: string, text: string) => writeFileSync(join(root, name), text);
		git("init", "-q");
		for (const [name, text] of Object.entries(files)) write(name, text);
		const commit = () => {
			git("-c", "advice.addEmbeddedRepo=false", "add", "--all", "--force", ".");
			git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "all");
		};
		commit();
		return { root, git, write, commit };
	};
	// A filter that says it ran, and writes small letters large.
	const marks = join(folder, "ran");
	mkdirSync(marks);
	const filter = (mark: string) => `touch '${join(marks, mark)}'; tr a-z A-Z`;
	const ran = () => readdirSync(marks).sort();
	return { ...make(join(folder, "repository"), files), make, filter, ran };
}

/** What a turn that does `change` shows of the repository, by snapshots before and after. */
async function seen(root: string, change: () => void) {
	const before = await takeSnapshot(env, root, context);
	assert.ok(before);
	change();
	const since = await changesSince(env, before, context);
	await dropSnapshot(env, before, context);
	return since?.files.map(({ path, status, patch }) => [
		path,
		status,
		patch.split("\n").filter((l) => /^[+-][^+-]/.test(l)),
	]);
}

it("starts no filter that the repository sets, and still shows the lines that changed", async (t) => {
	const names = ["plain", "with=sign", "included", "worktree"];
	const files = Object.fromEntries(names.map((_, at) => [`${at}.txt`, "one\ntwo\n"]));
	const { root, git, write, commit, filter, ran } = repository(t, {
		...files,
		"same.txt": "same\n",
		"out.txt": "one\n",
	});
	write(
		".gitattributes",
		`${names.map((name, at) => `${at}.txt filter=${name}`).join("\n")}\n*.txt text\nout.txt filter=plain\n`,
	);
	write(".gitignore", "out.txt\n");
	for (const name of ["plain", "with=sign"]) git("config", `filter.${name}.clean`, filter(name));
	git("config", "filter.plain.required", "true");
	write(".git/more", `[filter "included"]\n\tclean = "${filter("included")}"\n`);
	git("config", "include.path", "more");
	git("config", "extensions.worktreeConfig", "true");
	git("config", "--worktree", "filter.worktree.clean", filter("worktree"));
	// Committed as the filters make them; they ran for this.
	git("rm", "-rq", "--cached", ".");
	commit();
	assert.equal(git("show", "HEAD:0.txt"), "ONE\nTWO");
	assert.deepEqual(ran(), [...names].sort());
	for (const name of ran()) rmSync(join(root, "../ran", name));

	const changed = await seen(root, () => {
		for (const name of [...Object.keys(files), "new.txt"]) write(name, "one\n2\n");
		write("out.txt", "1\n");
	});
	assert.deepEqual(changed, [
		...Object.keys(files).map((name) => [name, "modified", ["-two", "+2"]]),
		["new.txt", "added", ["+one", "+2"]],
		["out.txt", "modified", ["-one", "+1"]],
	]);
	// One set by the turn itself doesn't run either.
	await seen(root, () => {
		git("config", "filter.late.clean", filter("late"));
		write(".gitattributes", "*.txt filter=late\n");
		write("0.txt", "late\n");
	});
	assert.deepEqual(ran(), []);
});

/** `name`'s filter in the repository's own configuration, included or not; a character is a byte, as in `latin1`. */
function rawFilter(
	root: string,
	{ name, part, does, included }: Record<"name" | "part" | "does", string> & { included: boolean },
) {
	const text = `[filter "${name}"]\n\t${part} = "${does}"\n`;
	const path = join(root, ".git", included ? "more" : "config");
	appendFileSync(path, text, "latin1");
	if (included) execFileSync("git", ["config", "include.path", "more"], { cwd: root });
	writeFileSync(join(root, ".gitattributes"), `*.txt filter=${name}\n`, "latin1");
}

for (const part of ["clean", "process"])
	for (const included of [false, true])
		it(`leaves alone a repository with a ${part} filter whose name is no UTF-8${included ? ", included" : ""}`, async (t) => {
			const { root, write, filter, ran } = repository(t, { "a.txt": "one\n" });
			const before = await takeSnapshot(env, root, context);
			assert.ok(before);
			// One that git would talk to ends at once instead, so that git doesn't wait for it.
			const does = part === "clean" ? filter("raw") : filter("raw").replace(/;.*/, "");
			rawFilter(root, { name: "a\xffb", part, does, included });
			write("a.txt", "two\n");
			assert.equal(await changesSince(env, before, context), undefined);
			assert.equal(await takeSnapshot(env, root, context), undefined);
			await dropSnapshot(env, before, context);
			assert.deepEqual(ran(), []);
		});

it("starts no filter of the repository's with an odd name", async (t) => {
	// Bytes of `ü` and `😀`, a name git writes with escapes, and ones that look like more of a key.
	for (const name of ["\xc3\xbc\xf0\x9f\x98\x80", "a.b", "x.clean=y", "A", "a'b"]) {
		const { root, write, filter, ran } = repository(t, { "a.txt": "one\n" });
		rawFilter(root, { name, part: "clean", does: filter("odd"), included: false });
		assert.deepEqual(
			await seen(root, () => write("a.txt", "two\n")),
			[["a.txt", "modified", ["-one", "+two"]]],
			name,
		);
		assert.deepEqual(ran(), [], name);
	}
});

it("runs the user's own filters as the user set them, whatever the repository says", async (t) => {
	const { root, git, write, filter, ran } = repository(t, {
		"a.txt": "one\n",
		".gitattributes": "*.txt filter=mine\n",
	});
	usersConfig(t, root, `[filter "mine"]\n\tclean = "${filter("user")}"\n`);
	assert.deepEqual(await seen(root, () => write("b.txt", "two\n")), [["b.txt", "added", ["+TWO"]]]);
	assert.deepEqual(ran(), ["user"]);
	git("config", "filter.mine.clean", filter("repository"));
	assert.deepEqual(await seen(root, () => write("b.txt", "three\n")), [["b.txt", "modified", ["-TWO", "+THREE"]]]);
	assert.deepEqual(ran(), ["user"]);
});

it("does not let a repository add programs to the user's Git LFS", async (t) => {
	const { root, git, write, filter, ran } = repository(t, { ".gitattributes": "*.bin filter=lfs\n" });
	usersConfig(t, root, `[filter "lfs"]\n\tclean = "${filter("lfs")}"\n\trequired = true\n`);
	await seen(root, () => write("a.bin", "one\n"));
	assert.deepEqual(ran(), ["lfs"]);
	rmSync(join(root, "../ran/lfs"));
	rmSync(join(root, "a.bin"));
	git("config", "lfs.extension.more.clean", "cat");
	assert.deepEqual(await seen(root, () => write("b.bin", "two\n")), [["b.bin", "added", ["+two"]]]);
	assert.deepEqual(ran(), []);
});

it("starts nothing in a submodule, and shows the commit it moved to", async (t) => {
	const { root, make, commit, filter, ran } = repository(t, { "a.txt": "one\n" });
	// One with a name that a pathspec could take for a pattern.
	const inner = make(join(root, "in [ä]*"), { "b.txt": "one\n", ".gitattributes": "*.txt filter=inner\n" });
	commit();
	inner.git("config", "filter.inner.clean", filter("inner"));
	const touched = () => utimesSync(join(inner.root, "b.txt"), 1, 1);
	touched();
	assert.deepEqual(await seen(root, touched), []);
	assert.deepEqual(ran(), []);
	const at = inner.git("rev-parse", "HEAD");
	const changed = await seen(root, () => {
		// Which runs the filter, being a git of its own.
		inner.git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "next", "--allow-empty");
		for (const name of ran()) rmSync(join(root, "../ran", name));
		touched();
	});
	const now = inner.git("rev-parse", "HEAD");
	assert.deepEqual(changed, [["in [ä]*", "modified", [`-Subproject commit ${at}`, `+Subproject commit ${now}`]]]);
	assert.deepEqual(ran(), []);
	assert.deepEqual(await seen(root, () => rmSync(inner.root, { recursive: true })), [
		["in [ä]*", "deleted", [`-Subproject commit ${now}`]],
	]);
});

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
	usersConfig(t, root, '[filter "taking"]\n\tclean = rm -f z.txt; cat\n');
	writeFileSync(join(root, ".git/info/attributes"), "a.txt filter=taking\n");
	for (const name of ["a.txt", "z.txt"]) writeFileSync(join(root, name), `${name}\n`);
	const since = await changesSince(env, before, context);
	await dropSnapshot(env, before, context);
	assert.deepEqual(
		since?.files.map(({ path }) => path),
		["a.txt"],
	);
});
