// Asks a running Neovim what its last `:Compile` came to, over a connection of its own. One fixed call, which reads; its
// arguments are data. The pane's connection has no time limit, this one has: nobody could end the wait here.

import type { Duplex } from "node:stream";
import type { AskedRun, CompileRun } from "./own.ts";
import { Rpc } from "./ui/rpc.ts";

/** Far above what a report takes (a few ms), and short enough for an agent to wait. */
const ANSWER_MS = 3000;

/** Loads nothing: a Neovim that started before the plugin knew `:Compile` has no such module. */
const READ = "local compile = package.loaded['pi.compile'] return compile and compile.report(...) or 'older'";

/** The run; `older`: this Neovim knows no `:Compile`; `busy`: it is at a question or hangs; undefined: it ended. Ends `socket`. */
export async function readRun(
	socket: Duplex,
	asked: AskedRun,
	patience = ANSWER_MS,
): Promise<CompileRun | "older" | "busy" | undefined> {
	const rpc = new Rpc({
		send: (bytes) => void socket.write(bytes),
		notified: () => {},
		broken: () => void socket.destroy(),
	});
	socket.on("data", (bytes: Buffer) => rpc.receive(bytes));
	socket.on("error", () => {});
	let ended = false;
	socket.on("close", () => {
		ended = true;
		rpc.close();
	});
	const late = Symbol("late");
	let timer: NodeJS.Timeout | undefined;
	const limit = new Promise<typeof late>((resolve) => {
		timer = setTimeout(() => resolve(late), patience);
	});
	try {
		const answer = await Promise.race([rpc.request("nvim_exec_lua", [READ, [asked]]), limit]);
		return answer === late ? "busy" : (answer as CompileRun | "older");
	} catch (error) {
		if (ended) return undefined;
		throw error;
	} finally {
		clearTimeout(timer);
		rpc.close();
		socket.destroy();
	}
}
