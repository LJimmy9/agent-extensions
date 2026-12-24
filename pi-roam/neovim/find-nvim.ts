// Finds Neovim on a machine: as the login shell finds it, then the server's own PATH, then the folders it is
// usually installed in. The first one that is new enough wins. What was found is remembered, in a file too, so only the
// first start ever pays for asking the shell; it is asked again once the program changed or went. A miss isn't
// remembered: "Check again" is just another look.

import { access, constants, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { devNull, userInfo } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { runProgram } from "@earendil-works/pi-roam/v1/server/shell-env";

/** The Neovim to start, and the PATH programs started from it get: the login shell's, as in a terminal. */
export type Nvim = { readonly path: string; readonly version: string; readonly shellPath: string | undefined };

export type Found =
	| { readonly kind: "found"; readonly nvim: Nvim }
	| { readonly kind: "missing" }
	| { readonly kind: "old"; readonly version: string };

/** What tells that a program is still the one that was asked for its version. */
type Remembered = Nvim & { readonly mark: string };

export type FinderOptions = {
	/** The file that remembers; without one, only the finder itself does. */
	readonly memory?: string;
	readonly home: string;
	/** The oldest version that will do, as `0.13`. */
	readonly needed: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
	/** Folders to look in last, instead of the usual ones. */
	readonly folders?: readonly string[];
	/** Looks around on another machine, whose `home` it is then. */
	readonly looks?: Looks;
};

/** How a finder looks around on a machine. */
export type Looks = {
	/** What `script` prints in the person's login shell. */
	readonly ask: (script: string) => Promise<string | undefined>;
	/** What the program at `path` says to `--version`. */
	readonly version: (path: string) => Promise<string | undefined>;
	/** The program at `path` as it is now: another one, or a newer one, has another mark. Undefined: none that runs. */
	readonly mark: (path: string) => Promise<string | undefined>;
};

const TEXTS = { start: "it didn't start", long: "it took too long", much: "it printed too much", stopped: "stopped" };

/** Startup files may print text of their own: these mark ours. */
const PATH_MARK = "pi-neovim-path:";
const ASK = `printf '${PATH_MARK}%s\\n' "$PATH"; command -v nvim`;

export class NvimFinder {
	readonly #options: FinderOptions;
	readonly #env: Readonly<Record<string, string | undefined>>;
	readonly #looks: Looks;
	#known: Remembered | undefined;
	#looking: Promise<Found> | undefined;

	constructor(options: FinderOptions) {
		this.#options = options;
		this.#env = options.env ?? process.env;
		this.#looks = options.looks ?? looksHere(this.#env, options.home);
	}

	/** The Neovim to start; looks for it unless the remembered one is still there. */
	find(): Promise<Found> {
		this.#looking ??= this.#find().finally(() => {
			this.#looking = undefined;
		});
		return this.#looking;
	}

	async #find(): Promise<Found> {
		const known = this.#known ?? (await this.#recall());
		if (known !== undefined && (await this.#looks.mark(known.path)) === known.mark) {
			this.#known = known;
			return { kind: "found", nvim: known };
		}
		const shell = await this.#askShell();
		const paths = [
			...(shell.nvim === undefined ? [] : [shell.nvim]),
			...[shell.path, this.#env.PATH].flatMap((path) => (path ?? "").split(delimiter)).map(nvimIn),
			...(this.#options.folders ?? usualFolders(this.#options.home)).map(nvimIn),
		];
		let old: string | undefined;
		for (const path of new Set(paths)) {
			if (path === undefined) continue;
			const mark = await this.#looks.mark(path);
			const version = mark === undefined ? undefined : await this.#versionOf(path);
			if (mark === undefined || version === undefined) continue;
			if (!isAtLeast(version, this.#options.needed)) {
				old ??= version;
				continue;
			}
			this.#known = { path, version, shellPath: shell.path, mark };
			// Only a shortcut: without it the next server looks again.
			await this.#remember(JSON.stringify(this.#known)).catch(() => {});
			return { kind: "found", nvim: this.#known };
		}
		return old === undefined ? { kind: "missing" } : { kind: "old", version: old };
	}

	async #remember(text: string): Promise<void> {
		const { memory } = this.#options;
		if (memory === undefined) return;
		await mkdir(dirname(memory), { recursive: true, mode: 0o700 });
		await writeFile(memory, text);
	}

	async #recall(): Promise<Remembered | undefined> {
		const { memory } = this.#options;
		if (memory === undefined) return undefined;
		try {
			const read: unknown = JSON.parse(await readFile(memory, "utf8"));
			const { path, version, shellPath, mark } = read as Record<string, unknown>;
			if (typeof path !== "string" || typeof version !== "string" || typeof mark !== "string") return undefined;
			if (!isAtLeast(version, this.#options.needed)) return undefined;
			return { path, version, mark, shellPath: typeof shellPath === "string" ? shellPath : undefined };
		} catch {
			return undefined;
		}
	}

	/** What the login shell calls `nvim`, and its PATH. */
	async #askShell(): Promise<{ nvim?: string; path?: string }> {
		const said = await this.#looks.ask(ASK).catch(() => undefined);
		return said === undefined ? {} : readShell(said);
	}

	async #versionOf(path: string): Promise<string | undefined> {
		const said = await this.#looks.version(path).catch(() => undefined);
		return said === undefined ? undefined : readVersion(said);
	}
}

/** Looks around on the server's machine. */
function looksHere(env: Readonly<Record<string, string | undefined>>, home: string): Looks {
	const common = { cwd: home, timeoutMs: 5000, texts: TEXTS };
	return {
		ask: async (script) => {
			const shell = env.SHELL || userShell();
			if (shell === undefined) return undefined;
			const answer = await runProgram(shell, ["-lic", script], { ...common, env, maxBytes: 1024 * 1024 });
			return answer.stdout.toString("utf8");
		},
		version: async (path) => {
			// Even asked only this it makes its log's file, among the person's own.
			const quiet = { ...env, NVIM_LOG_FILE: devNull };
			const answer = await runProgram(path, ["--version"], { ...common, env: quiet, maxBytes: 64 * 1024 });
			return answer.stdout.toString("utf8");
		},
		mark: markOf,
	};
}

/** Reads what `ASK` printed, among whatever else the shell's startup files did. */
export function readShell(output: string): { nvim?: string; path?: string } {
	const lines = output.split(/\r?\n/);
	const at = lines.findLastIndex((line) => line.includes(PATH_MARK));
	if (at < 0) return {};
	const marked = lines[at] as string;
	const path = marked.slice(marked.indexOf(PATH_MARK) + PATH_MARK.length);
	// An alias or a function answers with its text, not with a path.
	const nvim = lines
		.slice(at + 1)
		.find((line) => isAbsolute(line.trim()))
		?.trim();
	return { ...(path === "" ? {} : { path }), ...(nvim === undefined ? {} : { nvim }) };
}

/** `0.13.0` of `NVIM v0.13.0-dev-12+g123`; undefined for another program. */
export function readVersion(output: string): string | undefined {
	return /^NVIM v(\d+\.\d+(?:\.\d+)?)/m.exec(output)?.[1];
}

export function isAtLeast(version: string, needed: string): boolean {
	const [major = 0, minor = 0] = version.split(".").map(Number);
	const [neededMajor = 0, neededMinor = 0] = needed.split(".").map(Number);
	return major > neededMajor || (major === neededMajor && minor >= neededMinor);
}

function nvimIn(folder: string): string | undefined {
	return isAbsolute(folder) ? join(folder, "nvim") : undefined;
}

function usualFolders(home: string): readonly string[] {
	return [
		join(home, ".local/nvim/bin"),
		join(home, ".local/bin"),
		"/opt/homebrew/bin",
		"/usr/local/bin",
		"/usr/bin",
		"/opt/nvim/bin",
		"/snap/bin",
		"/home/linuxbrew/.linuxbrew/bin",
		join(home, ".nix-profile/bin"),
	];
}

function userShell(): string | undefined {
	try {
		return userInfo().shell ?? undefined;
	} catch {
		return undefined;
	}
}

async function markOf(path: string): Promise<string | undefined> {
	try {
		await access(path, constants.X_OK);
		const real = await realpath(path);
		const { size, mtimeMs } = await stat(real);
		return `${real} ${size} ${mtimeMs}`;
	} catch {
		return undefined;
	}
}
