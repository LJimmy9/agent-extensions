// The plugin's one holder of Neovims on the server, made at the first use: what `Neovim.open` starts and the sockets join.

import type { Socket } from "node:net";
import { join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { KeptTerminals } from "@earendil-works/pi-roam/v1/server/environments";
import { NvimFinder } from "./find-nvim.ts";
import { NEEDED } from "./own.ts";
import { neovimPlugin } from "./plugin.ts";
import { type End, keyOf, Neovims } from "./running.ts";

export class Host {
	readonly #machines = new Map<string, MachineId>();
	#finder: NvimFinder | undefined;
	#neovims: Neovims | undefined;
	#folder = "";

	/** Told once the server's folders are known; looks for Neovim ahead of the first pane. */
	start(dataDir: string, home: string): void {
		if (this.#finder !== undefined) return;
		this.#folder = join(dataDir, neovimPlugin.id("data").replace(/\.data$/, ""));
		this.#finder = new NvimFinder({ memory: join(this.#folder, "nvim.json"), home, needed: NEEDED });
		void this.#finder.find();
	}

	/**
	 * The Neovim of `folder` on `machine`, this device; `pi`: this Pi's id; `renew`: in place of one that hangs; `life`: that
	 * one or none.
	 */
	async open(
		folder: string,
		machine: MachineId,
		terminals: KeptTerminals,
		pi: string,
		{ renew = false, life }: { readonly renew?: boolean; readonly life?: string | undefined },
	) {
		const neovims = this.#of(pi);
		this.#machines.set(keyOf(folder), machine);
		if (life !== undefined) return neovims.rejoin(folder, life);
		return renew ? neovims.renew(folder, terminals) : neovims.open(folder, terminals);
	}

	/** A connection to the Neovim that runs for `folder`, also one of an earlier server's; it starts none. */
	running(folder: string, pi: string): Promise<Socket | undefined> {
		return this.#of(pi).connect(keyOf(folder));
	}

	#of(pi: string): Neovims {
		this.#neovims ??= new Neovims({
			folder: this.#folder,
			config: pluginFile("nvim"),
			// `start` came first: it runs as the plugin loads.
			finder: this.#finder as NvimFinder,
			scope: `${neovimPlugin.id("kept")}:${pi}`,
		});
		return this.#neovims;
	}

	/** The machine a folder's Neovim was opened for; undefined for one nobody opened since this server started. */
	machineOf(key: string): MachineId | undefined {
		return this.#machines.get(key);
	}

	async connect(key: string): Promise<Socket | undefined> {
		return this.#neovims?.connect(key);
	}

	/** Whether the Neovim of `key` is ended only to make place for a new one. */
	renewing(key: string): boolean {
		return this.#neovims?.renewing(key) ?? false;
	}

	/** How the Neovim of `key`, which closed a connection, ended; `running`: it didn't. */
	async ended(key: string): Promise<End> {
		return (await this.#neovims?.ended(key)) ?? "died";
	}
}
