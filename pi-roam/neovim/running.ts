// The Neovims that run on this device: one per folder, each a server on a unix socket of its own. It is started in a kept
// terminal only so that it lives on when this server restarts; nothing reads that terminal. Which one runs is told by the
// socket itself, whose name comes from the folder, so nothing has to be stored.

import { createHash } from "node:crypto";
import { access, chmod, lstat, mkdir, rm, stat } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KeptTerminals } from "@earendil-works/pi-roam/v1/server/environments";
import type { Found, Nvim, NvimFinder } from "./find-nvim.ts";
import { HELD_UP } from "./own.ts";
import { encode } from "./ui/msgpack.ts";

export type NeovimsOptions = {
	/** A folder of the plugin's own: the sockets, what the configuration remembers, where Neovim was found. */
	readonly folder: string;
	/** The built-in configuration's folder. */
	readonly config: string;
	readonly finder: Pick<NvimFinder, "find">;
	/** Keeps this Pi's programs apart from another's. */
	readonly scope: string;
};

/** What an `open` came to: running, or why not. */
export type Outcome = Exclude<Found, { kind: "found" }> | Ready | Failed;
export type Ready = { readonly kind: "ready"; readonly key: string; readonly life: string };
export type Failed = { readonly kind: "failed"; readonly detail: string };

export type Over = { readonly kind: "over"; readonly quit: boolean };
/** How a Neovim ended: somebody quit it, or it died; or it only closed a connection. */
export type End = "quit" | "died" | "running";

/** The longest socket path both macOS (104 bytes with the end mark) and Linux (108) take. */
const SOCKET_PATH_MAX = 103;
/** How long a new Neovim may take to answer; a slow disk's first start, far above the usual 50 ms. */
const START_MS = 10_000;
/** How long an ending one may take to remove its socket. */
const END_MS = 500;
const LOOK_MS = 4;
/** How long one that is asked to end may take before it is killed: a program that hangs hears no request. */
const TERM_MS = 1500;
/** One that hangs doesn't answer in this time; one that was only busy when its end was asked for does. */
const ANSWER_MS = 300;

export class Neovims {
	readonly #options: NeovimsOptions;
	readonly #starting = new Map<string, Promise<Outcome>>();
	/** Those being ended for a new one. */
	readonly #ending = new Set<string>();
	/** How the last one of a folder ended, until the next starts: each of its pages asks. */
	readonly #ends = new Map<string, Promise<End>>();
	readonly #connected = new Map<string, Set<Socket>>();
	#sockets: Promise<string> | undefined;

	constructor(options: NeovimsOptions) {
		this.#options = options;
	}

	/** The Neovim of `folder` (a real path), started if none runs. Those who ask at once share one start. */
	open(folder: string, terminals: KeptTerminals): Promise<Outcome> {
		const key = keyOf(folder);
		return this.#starting.get(key) ?? this.#share(key, this.#open(key, folder, terminals));
	}

	/** The Neovim of `folder` only if it still is the one of `life`: a page that lost it starts no other by itself. */
	async rejoin(folder: string, life: string): Promise<Ready | Over> {
		const key = keyOf(folder);
		const socket = await this.socketOf(key);
		const there = await ready(key, socket).catch(() => undefined);
		if (there !== undefined && there.life !== life) return { kind: "over", quit: false };
		const end = await this.ended(key);
		return end === "running" && there !== undefined ? there : { kind: "over", quit: end === "quit" };
	}

	/**
	 * Ends the Neovim of `folder`, which doesn't answer, whatever it is doing, and starts a new one. One that does answer
	 * is left alone: somebody else's page ended the hanging one already, or it came back.
	 */
	renew(folder: string, terminals: KeptTerminals): Promise<Outcome> {
		const key = keyOf(folder);
		const starting = this.#starting.get(key);
		if (starting !== undefined && this.#ending.has(key)) return starting;
		this.#ending.add(key);
		const renewed = async (): Promise<Outcome> => {
			await starting?.catch(() => {});
			const socket = await this.socketOf(key);
			if (await answers(socket)) return ready(key, socket);
			await this.#end(folder, terminals, 0);
			// Also of one that no kept terminal tells of any more.
			for (const connection of this.#connected.get(key) ?? []) connection.destroy();
			await rm(socket, { force: true });
			return this.#open(key, folder, terminals);
		};
		return this.#share(
			key,
			renewed().finally(() => this.#ending.delete(key)),
		);
	}

	/** Whether the Neovim of `key` is ended only to make place for a new one. */
	renewing(key: string): boolean {
		return this.#ending.has(key);
	}

	/** Those who ask for `key` until `outcome` is there get the same. */
	#share(key: string, outcome: Promise<Outcome>): Promise<Outcome> {
		const shared = outcome.finally(() => {
			if (this.#starting.get(key) === shared) this.#starting.delete(key);
		});
		this.#starting.set(key, shared);
		return shared;
	}

	/** A connection to the Neovim of `key`; undefined when none runs. */
	async connect(key: string): Promise<Socket | undefined> {
		const socket = await connectTo(await this.socketOf(key));
		if (socket === undefined) return undefined;
		const all = this.#connected.get(key) ?? new Set();
		this.#connected.set(key, all.add(socket));
		socket.once("close", () => all.delete(socket));
		return socket;
	}

	/** How the Neovim of `key`, which closed a connection, ended. One that was quit is wholly gone by then. */
	ended(key: string): Promise<End> {
		const known = this.#ends.get(key);
		if (known !== undefined) return known;
		const end = this.#ended(key);
		this.#ends.set(key, end);
		const forget = () => {
			if (this.#ends.get(key) === end) this.#ends.delete(key);
		};
		end.then((how) => how === "running" && forget(), forget);
		return end;
	}

	async #ended(key: string): Promise<End> {
		const quit = await this.#quitOf(key);
		const socket = await this.socketOf(key);
		if (await exists(quit)) {
			await gone(socket);
			await rm(quit, { force: true });
			return "quit";
		}
		const running = await connectTo(socket);
		running?.destroy();
		return running === undefined ? "died" : "running";
	}

	async socketOf(key: string): Promise<string> {
		this.#sockets ??= this.#socketFolder();
		return join(await this.#sockets, `${key}.sock`);
	}

	/** The file by which the configuration says that Neovim was quit; without it, it died. */
	async #quitOf(key: string): Promise<string> {
		return (await this.socketOf(key)).replace(/sock$/, "quit");
	}

	async #open(key: string, folder: string, terminals: KeptTerminals): Promise<Outcome> {
		const socket = await this.socketOf(key);
		const running = await connectTo(socket);
		if (running !== undefined) {
			running.destroy();
			// Its socket may be gone by now: it was just ending.
			const there = await ready(key, socket).catch(() => undefined);
			if (there !== undefined) return there;
		}
		const found = await this.#options.finder.find();
		if (found.kind !== "found") return found;
		// Nothing answers there: what is left is one that is just ending, which removes it itself, or a crash's.
		if (await exists(socket)) {
			await gone(socket);
			await rm(socket, { force: true });
		}
		// One that runs but can't be reached, its socket gone, would keep its unsaved text to itself for good.
		await this.#end(folder, terminals, END_MS);
		return this.#start(key, folder, socket, found.nvim, terminals);
	}

	/** Ends the programs kept for `folder`, those that don't end by themselves within `patience`, and forgets them. */
	async #end(folder: string, terminals: KeptTerminals, patience: number): Promise<void> {
		const { scope } = this.#options;
		const kept = async () =>
			(await terminals.list(scope)).filter(({ tag }) => (tag as { folder?: unknown } | null)?.folder === folder);
		const running = async () => (await kept()).filter(({ exitCode }) => exitCode === null);
		const gone = async (within: number) => {
			for (const until = Date.now() + within; ; await sleep(LOOK_MS)) {
				if ((await running()).length === 0) return true;
				if (Date.now() >= until) return false;
			}
		};
		if (!(await gone(patience))) {
			for (const { pid } of await running()) signal(pid, "SIGTERM");
			if (!(await gone(TERM_MS))) for (const { pid } of await running()) signal(pid, "SIGKILL");
		}
		for (const { id } of await kept()) await terminals.close(scope, id).catch(() => {});
	}

	async #start(
		key: string,
		folder: string,
		socket: string,
		nvim: Nvim,
		terminals: KeptTerminals,
	): Promise<Ready | Failed> {
		const { config, scope } = this.#options;
		const state = join(this.#options.folder, "state");
		await mkdir(state, { recursive: true, mode: 0o700 });
		const quit = await this.#quitOf(key);
		// Who asks how the last one ended still gets its own answer.
		await this.#ends.get(key);
		await rm(quit, { force: true });
		this.#ends.delete(key);
		let said = "";
		const remote = await terminals.open({
			cwd: folder,
			argv: [
				nvim.path,
				"--headless",
				"--clean",
				"--cmd",
				// From the environment, so no character of the path means anything; a comma would end it in 'runtimepath'.
				"let &rtp = escape($PI_NVIM_CONFIG, ',') . ',' . &rtp",
				"-u",
				join(config, "init.lua"),
				"--listen",
				socket,
			],
			env: {
				TERM: "xterm-256color",
				COLORTERM: "truecolor",
				...(nvim.shellPath === undefined ? {} : { PATH: nvim.shellPath }),
				PI_NVIM_CONFIG: config,
				PI_NVIM_STATE: state,
				PI_NVIM_QUIT: quit,
				NVIM_LOG_FILE: join(state, "nvim.log"),
				// Set when Pi itself was started from a Neovim's terminal; empty counts as unset.
				VIM: "",
				VIMRUNTIME: "",
				NVIM: "",
				NVIM_APPNAME: "",
			},
			cols: 80,
			rows: 24,
			keep: { scope, tag: { folder } },
			onData: (bytes) => {
				if (said.length < 4000) said += Buffer.from(bytes).toString("utf8");
			},
		});
		let ended = false;
		const kept = remote.kept;
		// The daemon keeps an ended program's output until told otherwise.
		const forget = () => (kept === undefined ? undefined : terminals.close(scope, kept).catch(() => {}));
		remote.exited.then(
			() => {
				ended = true;
				void forget();
			},
			// This server's connection ended, not the program.
			() => {},
		);
		void forgetEnded(terminals, scope);
		for (const until = Date.now() + START_MS; Date.now() < until; await sleep(LOOK_MS)) {
			const reached = await connectTo(socket);
			if (reached !== undefined) {
				reached.destroy();
				return ready(key, socket);
			}
			if (ended) return { kind: "failed", detail: plain(said) };
		}
		await forget();
		return { kind: "failed", detail: plain(said) };
	}

	/** Where the sockets are: a folder only this user can enter, since a socket itself lets everyone in. */
	async #socketFolder(): Promise<string> {
		const { folder } = this.#options;
		await privateFolder(folder);
		if (Buffer.byteLength(join(folder, `${keyOf("")}.sock`)) <= SOCKET_PATH_MAX) return folder;
		const short = join(tmpdir(), `pi-neovim-${keyOf(folder)}`);
		const place = Buffer.byteLength(short) + 18 <= SOCKET_PATH_MAX ? short : `/tmp/pi-neovim-${keyOf(folder)}`;
		await privateFolder(place);
		return place;
	}
}

/** A Neovim makes its socket anew, so the file tells its life. */
async function ready(key: string, socket: string): Promise<Ready> {
	const { ino, birthtimeMs } = await stat(socket);
	return { kind: "ready", key, life: `${ino}-${birthtimeMs}` };
}

/** Waits until an ending Neovim has removed its `socket`, so that the next start meets no trace of it. */
async function gone(socket: string): Promise<void> {
	for (const until = Date.now() + END_MS; Date.now() < until; await sleep(LOOK_MS))
		if (!(await exists(socket))) return;
}

/** The name of a folder's Neovim. */
export function keyOf(folder: string): string {
	return createHash("sha256").update(folder).digest("hex").slice(0, 12);
}

/** Makes `path`, or takes one that is this user's own and nobody else's: in /tmp anyone could have made it first. */
async function privateFolder(path: string): Promise<void> {
	await mkdir(path, { recursive: true, mode: 0o700 });
	const made = await lstat(path);
	const me = process.getuid?.();
	if (!made.isDirectory() || (me !== undefined && made.uid !== me)) throw new Error(`${path} belongs to someone else`);
	if ((made.mode & 0o077) !== 0) await chmod(path, 0o700);
}

/** Programs of earlier servers' that ended while no server was there to forget them. */
async function forgetEnded(terminals: KeptTerminals, scope: string): Promise<void> {
	try {
		for (const { id, exitCode } of await terminals.list(scope))
			if (exitCode !== null) await terminals.close(scope, id).catch(() => {});
	} catch {
		// Only tidying: the next start tries again.
	}
}

function connectTo(path: string): Promise<Socket | undefined> {
	return new Promise((resolve) => {
		const socket = connect(path);
		const failed = () => {
			socket.destroy();
			resolve(undefined);
		};
		socket.once("error", failed);
		socket.once("connect", () => {
			socket.off("error", failed);
			resolve(socket);
		});
	});
}

/** Whether the Neovim at `path` answers and takes keys; one that hangs still takes connections. */
async function answers(path: string): Promise<boolean> {
	const socket = await connectTo(path);
	if (socket === undefined) return false;
	const answered = new Promise<boolean>((resolve) => {
		// The answer ends with its value, and that is `""`, one byte in MessagePack.
		socket.once("data", (bytes) => resolve(bytes.at(-1) === 0xa0));
		socket.once("error", () => resolve(false));
		socket.once("close", () => resolve(false));
		setTimeout(() => resolve(false), ANSWER_MS);
	});
	socket.write(encode([0, 0, "nvim_eval", [HELD_UP]]));
	try {
		return await answered;
	} finally {
		socket.destroy();
	}
}

/** The daemon says it runs, so the number is still that program's; it may end just now. */
function signal(pid: number, name: "SIGTERM" | "SIGKILL"): void {
	try {
		process.kill(pid, name);
	} catch {
		// Gone already.
	}
}

/** What a program wrote for a terminal, as text for people. */
function plain(output: string): string {
	return (
		output
			// biome-ignore lint/suspicious/noControlCharactersInRegex: a terminal's own control sequences.
			.replace(/\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|.)/g, "")
			// biome-ignore lint/suspicious/noControlCharactersInRegex: as above.
			.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
			.trim()
			.slice(0, 600)
	);
}

function exists(path: string): Promise<boolean> {
	return access(path).then(
		() => true,
		() => false,
	);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
