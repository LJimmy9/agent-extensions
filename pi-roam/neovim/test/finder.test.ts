// Where Neovim is looked for, with stand-ins for the shell and for Neovim.

import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { isAtLeast, NvimFinder, readShell, readVersion } from "../find-nvim.ts";

let folder: string;
let memory: string;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "nvim find's-"));
	memory = join(folder, "not yet made", "nvim.json");
	await writeFile(join(folder, "asked"), "");
});
afterEach(() => rm(folder, { recursive: true }));

async function program(path: string, text: string): Promise<string> {
	await mkdir(join(path, ".."), { recursive: true });
	await writeFile(path, `#!/bin/sh\n${text}\n`);
	await chmod(path, 0o755);
	return path;
}

const nvim = (name: string, version: string) =>
	program(join(folder, name, "nvim"), `echo "NVIM v${version}"\necho "Build type: Release"`);

/** A login shell with a talkative startup file and `path` as its PATH; it counts how often it is asked. */
const shell = (path: string) =>
	program(
		join(folder, "sh"),
		`echo asked >> '${folder.replaceAll("'", "'\\''")}/asked'\necho "Welcome back!"\nPATH="${path}"; export PATH\n[ "$1" = -lic ] && exec /bin/sh -c "$2"`,
	);

const finder = (options: { shell?: string; path?: string; folders?: string[] }) =>
	new NvimFinder({
		memory,
		home: folder,
		needed: "0.13",
		folders: options.folders ?? [],
		env: { SHELL: options.shell ?? "/nowhere", PATH: options.path ?? "" },
	});

it("takes the login shell's Neovim before the server's, and its PATH with it", async () => {
	await nvim("theirs", "0.13.0");
	const path = await nvim("mine", "0.14.1");
	const found = await finder({ shell: await shell(`${folder}/mine:/usr/bin`), path: `${folder}/theirs` }).find();
	assert.deepEqual(found.kind === "found" && [found.nvim.path, found.nvim.version, found.nvim.shellPath], [
		path,
		"0.14.1",
		`${folder}/mine:/usr/bin`,
	]);
});

it("goes on to the server's PATH and the usual folders when a found one is too old", async () => {
	await nvim("old", "0.10.4");
	const path = await nvim("usual", "0.13.0");
	const options = { shell: await shell(`${folder}/old`), path: `${folder}/old` };
	assert.deepEqual(await finder(options).find(), { kind: "old", version: "0.10.4" });
	const found = await finder({ ...options, folders: [`${folder}/usual`] }).find();
	assert.equal(found.kind === "found" && found.nvim.path, path);
});

it("leaves no log of its own among the person's", async () => {
	const seen = join(folder, "log-file");
	const path = await program(
		join(folder, "logs", "nvim"),
		`echo "$NVIM_LOG_FILE" > '${seen.replaceAll("'", "'\\''")}'\necho "NVIM v0.13.0"`,
	);
	const found = await finder({ path: dirname(path) }).find();
	assert.equal(found.kind, "found");
	assert.equal((await readFile(seen, "utf8")).trim(), "/dev/null");
});

it("answers a miss, and looks again the next time", async () => {
	const it = finder({ path: `${folder}/bin` });
	assert.deepEqual(await it.find(), { kind: "missing" });
	await nvim("bin", "0.13.0");
	assert.equal((await it.find()).kind, "found");
});

it("asks the shell once, also after a restart, until the program changes", async () => {
	const asked = async () => (await readFile(join(folder, "asked"), "utf8")).split("\n").length - 1;
	const options = { shell: await shell(`${folder}/bin`) };
	await nvim("bin", "0.13.0");
	const first = finder(options);
	await Promise.all([first.find(), first.find()]);
	await first.find();
	await finder(options).find();
	assert.equal(await asked(), 1);
	await nvim("bin", "0.13.10");
	const found = await finder(options).find();
	assert.equal(found.kind === "found" && found.nvim.version, "0.13.10");
	assert.equal(await asked(), 2);
});

it("reads versions and shells", () => {
	assert.equal(readVersion("NVIM v0.13.0-dev-12+gabc\nBuild type"), "0.13.0");
	assert.equal(readVersion("vim 9"), undefined);
	assert.deepEqual(
		["0.13", "0.13.4", "0.14", "1.0", "0.12.9", "0.9"].map((version) => isAtLeast(version, "0.13")),
		[true, true, true, true, false, false],
	);
	assert.deepEqual(readShell("hello\npi-neovim-path:/a b:/c\n/a b/nvim\n"), { path: "/a b:/c", nvim: "/a b/nvim" });
	assert.deepEqual(readShell("pi-neovim-path:/a\nalias nvim='nvim -u x'\n"), { path: "/a" });
	assert.deepEqual(readShell("nothing"), {});
});
