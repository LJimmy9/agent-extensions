// A machine Pi reaches through its daemon there (a container, an SSH host): `Place` over what Pi has of every machine, its
// commands, files and terminals. Neovim, its files and its socket are all there. Bytes go to and from the socket through
// `nvim/relay.lua`, which Neovim itself runs in a terminal there: a terminal is the only two-way pipe Pi's server has to
// any machine, and nothing listens on the network.

import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { Duplex } from "node:stream";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { RemoteTerminal } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { Looks, NvimFinder } from "./find-nvim.ts";
import type { Place } from "./place.ts";

/** The machine as it is reached now: a host is good only until its connection is dropped. */
export type Reach = () => Promise<MachineHost>;

/** A command there takes milliseconds; a login shell's startup files may take a while. */
const COMMAND_S = 10;
/** The relay says it once it is connected. What comes before is not Neovim's. */
const JOINED = "pi-neovim-joined\n";
/** How long the relay may take for that. */
const JOIN_MS = 10_000;
/** A terminal can't be paused: a page this far behind is connected anew, and gets the picture as it is then. */
const BEHIND_MAX = 64 * 1024 * 1024;

type Said = { readonly code: number; readonly output: string };

/** Runs a program there; its output is what it wrote on stdout. */
async function run(reach: Reach, argv: readonly string[], env: Record<string, string> = {}): Promise<Said> {
	const host = await reach();
	let output = "";
	const ran = await host.env.exec(
		argv,
		{
			cwd: host.home,
			env,
			timeout: COMMAND_S,
			onOutput: (text, _context, { stream }) => {
				if (stream === "stdout" && output.length < 1024 * 1024) output += text;
			},
		},
		context,
	);
	if (!ran.ok) throw ran.error;
	return { code: ran.value.exitCode, output };
}

const sh = (reach: Reach, script: string, ...args: string[]) => run(reach, ["/bin/sh", "-c", script, "sh", ...args]);

/** How a finder looks around there. */
export function looksOn(reach: Reach): Looks {
	return {
		ask: async (script) =>
			(await sh(reach, '[ -x "$SHELL" ] || SHELL=/bin/sh; exec "$SHELL" -lic "$1"', script)).output,
		// One that isn't there can't be started.
		version: (path) =>
			run(reach, [path, "--version"], { NVIM_LOG_FILE: "/dev/null" }).then(
				({ output }) => output,
				() => undefined,
			),
		mark: async (path) => {
			const { code, output } = await sh(reach, `[ -f "$1" ] && [ -x "$1" ] && ls -lLid -- "$1"`, path);
			return code === 0 ? output.trim() : undefined;
		},
	};
}

export type OtherMachineOptions = {
	readonly reach: Reach;
	/** The plugin's own folder there. */
	readonly folder: string;
	/** The built-in configuration's folder on this device. */
	readonly config: string;
	readonly finder: Pick<NvimFinder, "find">;
};

export function otherMachine({ reach, folder, config, finder }: OtherMachineOptions): Place {
	let putting: Promise<string> | undefined;
	const putConfig = () => {
		putting ??= put(reach, config, folder).finally(() => {
			putting = undefined;
		});
		return putting;
	};
	return {
		folder,
		temporary: "/tmp",
		config: putConfig,
		exists: async (path) => (await sh(reach, `[ -e "$1" ]`, path)).code === 0,
		remove: async (path) => {
			await sh(reach, `rm -f -- "$1"`, path);
		},
		privateFolder: async (path) => {
			const script = `umask 077; mkdir -p -- "$1" && [ ! -L "$1" ] && [ -O "$1" ] && chmod 700 -- "$1"`;
			if ((await sh(reach, script, path)).code !== 0) throw new Error(`${path} can't be made, or is someone else's`);
		},
		lifeOf: async (path) => {
			// GNU's, then the BSDs' and macOS's.
			const script = `stat -c '%i-%.9Y' -- "$1" 2>/dev/null || stat -f '%i-%Fm' -- "$1"`;
			const { code, output } = await sh(reach, script, path);
			if (code !== 0) throw new Error(`nothing at ${path}`);
			return output.trim();
		},
		connect: async (path) => {
			if ((await sh(reach, `[ -S "$1" ]`, path)).code !== 0) return undefined;
			const found = await finder.find();
			if (found.kind !== "found") throw new Error("Neovim isn't there any more");
			return relayTo(await reach(), [found.nvim.path, "--clean", "-l", `${await putConfig()}/relay.lua`, path]);
		},
		signal: async (pid, name) => {
			await sh(reach, `kill -s "$2" "$1"`, String(pid), name);
		},
	};
}

/** Starts the relay and answers its end of the pipe; undefined when nobody listens at the socket. */
async function relayTo(host: MachineHost, argv: readonly string[]): Promise<Duplex | undefined> {
	if (host.terminals === undefined) throw new Error("the machine has no terminals");
	const { promise, resolve, reject } = Promise.withResolvers<boolean>();
	const pipe = new Relayed();
	let before: Buffer | undefined = Buffer.alloc(0);
	const terminal = await host.terminals.open({
		cwd: host.home,
		argv,
		env: { TERM: "dumb", NVIM_LOG_FILE: "/dev/null", VIM: "", VIMRUNTIME: "", NVIM: "", NVIM_APPNAME: "" },
		cols: 80,
		rows: 24,
		onData: (bytes) => {
			if (before === undefined) return pipe.arrived(bytes);
			before = Buffer.concat([before, bytes]);
			const at = before.indexOf(JOINED);
			if (at < 0) return;
			const rest = before.subarray(at + JOINED.length);
			before = undefined;
			if (rest.length > 0) pipe.arrived(rest);
			resolve(true);
		},
	});
	pipe.over(terminal);
	const over = () => {
		resolve(false);
		pipe.finish();
	};
	terminal.exited.then(over, over);
	const late = setTimeout(() => reject(new Error("the machine takes too long to answer")), JOIN_MS);
	const joined = await promise.catch((error: unknown) => {
		pipe.destroy();
		throw error;
	});
	clearTimeout(late);
	if (joined) return pipe;
	pipe.destroy();
	return undefined;
}

/** A relay's terminal as a stream. */
class Relayed extends Duplex {
	#terminal: RemoteTerminal | undefined;

	constructor() {
		super({ allowHalfOpen: false });
	}

	over(terminal: RemoteTerminal): void {
		this.#terminal = terminal;
	}

	arrived(bytes: Uint8Array): void {
		if (this.destroyed) return;
		this.push(Buffer.from(bytes));
		if (this.readableLength > BEHIND_MAX) this.destroy();
	}

	/** The relay ended: once what it sent is read, so does this. */
	finish(): void {
		if (!this.destroyed) this.push(null);
	}

	override _read(): void {}

	override _write(bytes: Buffer, _encoding: BufferEncoding, done: () => void): void {
		this.#terminal?.write(bytes);
		done();
	}

	override _destroy(error: Error | null, done: (error: Error | null) => void): void {
		this.#terminal?.close();
		done(error);
	}
}

/**
 * Puts the configuration in a folder named by what is in it: one that runs loads parts of its own later, so an update
 * must not change them.
 */
async function put(reach: Reach, config: string, folder: string): Promise<string> {
	const names = (await readdir(config, { recursive: true, withFileTypes: true }))
		.filter((entry) => entry.isFile())
		.map((entry) => relative(config, join(entry.parentPath, entry.name)))
		.sort();
	const files = await Promise.all(names.map(async (name) => ({ name, bytes: await readFile(join(config, name)) })));
	const hash = createHash("sha256");
	for (const { name, bytes } of files) hash.update(`${name}\0${bytes.length}\0`).update(bytes);
	const target = `${folder}/config-${hash.digest("hex").slice(0, 12)}`;
	if ((await sh(reach, `[ -d "$1" ]`, target)).code === 0) return target;
	const { env } = await reach();
	// Whole or not at all: another Pi, or this one after a lost connection, may do the same.
	const made = `${target}.${randomUUID()}`;
	await Promise.all(
		files.map(async ({ name, bytes }) => {
			const wrote = await env.writeFile(`${made}/${name}`, bytes, context);
			if (!wrote.ok) throw wrote.error;
		}),
	);
	const { code } = await sh(reach, `if [ -d "$2" ]; then rm -rf -- "$1"; else mv -- "$1" "$2"; fi`, made, target);
	if (code !== 0) throw new Error(`${target} can't be made`);
	return target;
}
