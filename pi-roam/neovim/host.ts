// The plugin's one holder of Neovims on the server, made at the first use: what `Neovim.open` starts and the sockets join.

import { join, posix } from "node:path";
import type { Duplex } from "node:stream";
import { pluginFile } from "@earendil-works/chord/plugins";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { KeptTerminals, MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { NvimFinder } from "./find-nvim.ts";
import { looksOn, otherMachine, type Reach } from "./other-machine.ts";
import { NEEDED } from "./own.ts";
import { thisDevice } from "./place.ts";
import { neovimPlugin } from "./plugin.ts";
import { type End, Neovims } from "./running.ts";

/** The plugin's own folder in Pi's data folder, on whichever machine. */
const FOLDER = neovimPlugin.id("data").replace(/\.data$/, "");

/** Another machine than this device: as it is reached now, and how to reach it later. */
export type Other = { readonly host: MachineHost; readonly reach: Reach };

type Opening = {
	/** In place of one that hangs. */
	readonly renew?: boolean;
	/** That one or none. */
	readonly life?: string | undefined;
	/** Absent for this device. */
	readonly other?: Other | undefined;
};

export class Host {
	/** By a Neovim's key: the machine it was opened on, and that machine's Neovims. */
	readonly #opened = new Map<string, { readonly machine: MachineId; readonly neovims: Neovims }>();
	readonly #others = new Map<MachineId, Neovims>();
	#finder: NvimFinder | undefined;
	#here: Neovims | undefined;
	#folder = "";

	/** Told once the server's folders are known; looks for Neovim ahead of the first pane. */
	start(dataDir: string, home: string): void {
		if (this.#finder !== undefined) return;
		this.#folder = join(dataDir, FOLDER);
		this.#finder = new NvimFinder({ memory: join(this.#folder, "nvim.json"), home, needed: NEEDED });
		void this.#finder.find();
	}

	/** The Neovim of `folder` on `machine`; `pi`: this Pi's id. */
	async open(folder: string, machine: MachineId, terminals: KeptTerminals, pi: string, opening: Opening) {
		const { renew = false, life, other } = opening;
		const neovims = this.#of(machine, pi, other);
		this.#opened.set(neovims.keyOf(folder), { machine, neovims });
		if (life !== undefined) return neovims.rejoin(folder, life);
		return renew ? neovims.renew(folder, terminals) : neovims.open(folder, terminals);
	}

	/** A connection to the Neovim that runs for `folder`, also one of an earlier server's; it starts none. */
	running(folder: string, machine: MachineId, pi: string, other: Other | undefined): Promise<Duplex | undefined> {
		const neovims = this.#of(machine, pi, other);
		return neovims.connect(neovims.keyOf(folder));
	}

	#of(machine: MachineId, pi: string, other: Other | undefined): Neovims {
		const scope = `${neovimPlugin.id("kept")}:${pi}`;
		return other === undefined ? this.#onThisDevice(scope) : this.#on(machine, other, scope);
	}

	#onThisDevice(scope: string): Neovims {
		this.#here ??= new Neovims({
			place: thisDevice({ folder: this.#folder, config: pluginFile("nvim") }),
			// `start` came first: it runs as the plugin loads.
			finder: this.#finder as NvimFinder,
			scope,
		});
		return this.#here;
	}

	#on(machine: MachineId, { host, reach }: Other, scope: string): Neovims {
		const known = this.#others.get(machine);
		if (known !== undefined) return known;
		const finder = new NvimFinder({ home: host.home, needed: NEEDED, env: {}, looks: looksOn(reach) });
		// Pi's data folder there is the one its uploads are in.
		const folder = posix.join(posix.dirname(host.uploads), FOLDER);
		const place = otherMachine({ reach, folder, config: pluginFile("nvim"), finder });
		const neovims = new Neovims({ place, finder, scope, machine });
		this.#others.set(machine, neovims);
		return neovims;
	}

	/** The machine a folder's Neovim was opened for; undefined for one nobody opened since this server started. */
	machineOf(key: string): MachineId | undefined {
		return this.#opened.get(key)?.machine;
	}

	async connect(key: string): Promise<Duplex | undefined> {
		return this.#opened.get(key)?.neovims.connect(key);
	}

	/** Whether the Neovim of `key` is ended only to make place for a new one. */
	renewing(key: string): boolean {
		return this.#opened.get(key)?.neovims.renewing(key) ?? false;
	}

	/** How the Neovim of `key`, which closed a connection, ended; `running`: it didn't. */
	async ended(key: string): Promise<End> {
		return (await this.#opened.get(key)?.neovims.ended(key)) ?? "died";
	}
}
