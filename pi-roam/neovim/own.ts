// What the page asks of the server: a Neovim for the folder its session works in, answered as the address of its socket.
// And what a session's worker asks for its agents: what `:Compile` came to in that Neovim.

import {
	arr,
	bool,
	int,
	lit,
	method,
	num,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { neovimPlugin } from "./plugin.ts";

/** The oldest Neovim the configuration runs on. */
export const NEEDED = "0.13";

/** Where the sockets are served: `<ATTACH_PATH>/<session>/<folder key>`. */
export const ATTACH_PATH = neovimPlugin.route("attach");

/**
 * Vim script for whether Neovim takes keys: "" when it does. In a wait inside a command or a callback it answers the page
 * all the same, but no key reaches it.
 */
export const HELD_UP = "state('Scw')";

/** Somebody quit Neovim: the pane closes. */
export const CLOSE_QUIT = 4001;
/** Neovim ended by itself, or was ended: the pane stays and says so. */
export const CLOSE_DIED = 4002;
/** No access (any more): the page doesn't try again by itself. */
export const CLOSE_REFUSED = 4003;

/**
 * What `open` answers: the socket's address, good for one connection, or why there is none. `life` tells one Neovim from
 * the next in the same folder.
 */
export const Opened = union([
	/** `here`: on the device Pi runs on, whose clipboard may be the page's. */
	obj({ kind: lit("ready"), url: str(), life: str(), here: bool() }),
	/** The Neovim asked for is no more; `quit`: somebody quit it. */
	obj({ kind: lit("over"), quit: bool() }),
	obj({ kind: lit("missing") }),
	obj({ kind: lit("old"), version: str() }),
	obj({ kind: lit("noUse") }),
	/** The session's machine is of a kind that can't run it: Windows. */
	obj({ kind: lit("elsewhere") }),
	obj({ kind: lit("gone") }),
	/** This Pi can't start programs that outlive it. */
	obj({ kind: lit("cantKeep") }),
	/** `detail`: what Neovim or the system said; `""`: nothing. */
	obj({ kind: lit("failed"), detail: str() }),
]);

export type Opened = Static<typeof Opened>;

/** A session's Neovim, for a person present there. */
export const Neovim = neovimPlugin.remote("neovim", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** Finds the Neovim of folder `at`, or starts it; with a `life`, only that one, and starts none. */
		open: method(obj({ at: Location, life: opt(str()) }), Opened),
		/** Ends the Neovim of folder `at`, which doesn't answer, and starts a new one; one that answers is left alone. */
		renew: method(obj({ at: Location }), Opened),
	},
});

/** The most lines of output one read answers. */
export const MOST_LINES = 2000;

/** Which lines of the output: from `from` on, or its last ones. */
export const AskedRun = obj({ from: opt(int({ min: 1 })), lines: int({ min: 1, max: MOST_LINES }) });
export type AskedRun = Static<typeof AskedRun>;

/** What `report` in `nvim/lua/pi/compile/init.lua` answers. */
export const CompileRun = union([
	obj({ state: lit("none") }),
	obj({
		state: oneOf("running", "ok", "failed", "stopped"),
		command: str(),
		folder: str(),
		exitCode: opt(int()),
		signal: opt(int()),
		/** Seconds since 1970. */
		startedAt: int(),
		seconds: num(),
		errors: int(),
		warnings: int(),
		places: arr(obj({ file: str(), line: int(), column: int(), type: oneOf("E", "W", "I"), text: str() })),
		placesTotal: int(),
		output: str(),
		from: int(),
		to: int(),
		linesTotal: int(),
		firstKept: int(),
	}),
]);
export type CompileRun = Static<typeof CompileRun>;

/** A session's Neovim, for the session's own agents: it only reads, and starts none. */
export const NeovimTools = neovimPlugin.remote("neovim-tools", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		run: method(
			obj({ at: Location, asked: AskedRun }),
			union([
				obj({ kind: lit("run"), run: CompileRun }),
				obj({ kind: oneOf("elsewhere", "notRunning", "older", "busy") }),
			]),
		),
	},
});
