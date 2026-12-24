// The machine a Neovim runs on, as `running.ts` needs it: files, signals and connections there. `thisDevice` is the one
// Pi runs on; `other-machine.ts` has the others.

import { access, chmod, lstat, mkdir, rm, stat } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import type { Duplex } from "node:stream";

export type Place = {
	/** The plugin's own folder there: the sockets, and what the configuration remembers. */
	readonly folder: string;
	/** Its folder for what is temporary. */
	readonly temporary: string;
	/** The built-in configuration's folder there, put there first if need be. */
	readonly config: () => Promise<string>;
	readonly exists: (path: string) => Promise<boolean>;
	readonly remove: (path: string) => Promise<void>;
	/** Makes `path`, or takes one that is this user's own and nobody else's: in /tmp anyone could have made it first. */
	readonly privateFolder: (path: string) => Promise<void>;
	/** Tells the socket at `path` from a later one of the same name; rejects when there is none. */
	readonly lifeOf: (path: string) => Promise<string>;
	/** A connection to the Neovim that listens at `path`; undefined when none does. */
	readonly connect: (path: string) => Promise<Duplex | undefined>;
	/** Sends a signal to a program that may have ended just now. */
	readonly signal: (pid: number, name: "TERM" | "KILL") => Promise<void>;
};

export function thisDevice(options: { readonly folder: string; readonly config: string }): Place {
	return {
		folder: options.folder,
		temporary: tmpdir(),
		config: async () => options.config,
		exists: (path) =>
			access(path).then(
				() => true,
				() => false,
			),
		remove: (path) => rm(path, { force: true }),
		privateFolder: async (path) => {
			await mkdir(path, { recursive: true, mode: 0o700 });
			const made = await lstat(path);
			const me = process.getuid?.();
			if (!made.isDirectory() || (me !== undefined && made.uid !== me))
				throw new Error(`${path} belongs to someone else`);
			if ((made.mode & 0o077) !== 0) await chmod(path, 0o700);
		},
		lifeOf: async (path) => {
			const { ino, birthtimeMs } = await stat(path);
			return `${ino}-${birthtimeMs}`;
		},
		connect: (path) =>
			new Promise((resolve) => {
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
			}),
		signal: async (pid, name) => {
			try {
				process.kill(pid, `SIG${name}`);
			} catch {
				// Gone already.
			}
		},
	};
}
