// The socket a pane is connected with (`<ATTACH_PATH>/<session>/<folder key>`). It is the person's whose sign-in the
// single-use address was made for, and lets them do what a terminal on that machine would, so it asks for the same: Use
// of the machine the session works on, now and for as long as the socket is open. Read alone isn't enough: whoever speaks
// to Neovim can run anything.

import type { Duplex } from "node:stream";
import {
	type Ctx,
	checkValue,
	contribute,
	type FacetHost,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { Machines } from "@earendil-works/pi-roam/v1/environments";
import { abortWhenLost, Http, type HttpRequest, type WebSocketHandle } from "@earendil-works/pi-roam/v1/server";
import type { Host } from "./host.ts";
import { ATTACH_PATH, CLOSE_DIED, CLOSE_QUIT, CLOSE_REFUSED } from "./own.ts";
import { Early, pipe } from "./pipe.ts";
import { neovimPlugin } from "./plugin.ts";
import type { End } from "./running.ts";

/** Something changed that the page can't know: it asks for a new address and connects again. */
const CLOSE_AGAIN = 4000;
/** One paste of the page's comes in small pieces, but an RPC message may be any size. */
const MAX_MESSAGE = 16 * 1024 * 1024;

export function serveAttach(facet: FacetHost<PiRoamPrincipal>, host: Host): void {
	contribute(facet, neovimPlugin.id("attach"), (self) => {
		self.contribute(Http, {
			sockets: { [`${ATTACH_PATH}/:session/:key`]: (socket, request, ctx) => attach(socket, request, host, ctx) },
			maxPayload: MAX_MESSAGE,
		});
	});
}

async function attach(socket: WebSocketHandle, request: HttpRequest, host: Host, ctx: Ctx): Promise<void> {
	const early = new Early(socket);
	const { session: asked, key = "" } = request.params;
	const machine = host.machineOf(key);
	if (asked === undefined || checkValue(SessionId, asked) !== undefined || machine === undefined)
		return socket.close(CLOSE_AGAIN, "unknown");
	if (ctx.principal?.kind !== "person") return socket.close(CLOSE_REFUSED, "refused");
	const machines = await machinesOf(asked as SessionId, ctx);
	if (machines === undefined) return socket.close(CLOSE_REFUSED, "refused");
	const watch = await machines.machines.watch(ctx).catch((error: unknown) => {
		machines.release();
		throw error;
	});
	const lost = new AbortController();
	const end = () => {
		lost.abort();
		void watch.stop();
		machines.release();
	};
	if (socket.readyState !== socket.OPEN) return end();
	socket.once("close", end);
	const mayUse = (rows: typeof watch.value.rows) =>
		rows.some((row) => row.machine === machine && row.access === "use");
	if (!mayUse(watch.value.rows)) return socket.close(CLOSE_REFUSED, "refused");
	// Refused means at once: nothing typed after it may reach Neovim while the socket still closes.
	let nvim: Duplex | undefined;
	const refuse = () => {
		nvim?.destroy();
		socket.close(CLOSE_REFUSED, "refused");
	};
	abortWhenLost(machines, "machines", lost, ctx);
	lost.signal.addEventListener("abort", refuse, { once: true });
	watch.start(async (call) => {
		if (call.kind === "value") {
			if (!mayUse(call.value.rows)) refuse();
			return;
		}
		// A list that can't be read can't tell of a withdrawn access: the page attaches again, and it is read anew.
		nvim?.destroy();
		socket.close(CLOSE_AGAIN, "again");
	});
	void watch.closed.then((ended) => {
		if (ended.kind !== "stopped") socket.close(CLOSE_AGAIN, "again");
	});
	const told = async () => {
		// Ended only to make place for a new one: whoever types here on didn't ask for that.
		// A machine that can't be reached can't tell: the page tries again.
		const end = host.renewing(key) ? "died" : await host.ended(key).catch((): End => "running");
		if (end === "running") socket.close(CLOSE_AGAIN, "again");
		else socket.close(end === "quit" ? CLOSE_QUIT : CLOSE_DIED, end);
	};
	try {
		nvim = await host.connect(key);
	} catch {
		// Its machine can't be reached: the page's next try says so.
		return socket.close(CLOSE_AGAIN, "again");
	}
	if (nvim === undefined) return told();
	if (socket.readyState !== socket.OPEN) {
		nvim.destroy();
		return;
	}
	pipe(early, nvim, () => {
		// The page may start the next one as soon as it hears of the end.
		if (socket.readyState === socket.OPEN) void told();
	});
}

/** `Machines` of `session`, held as the request's person; none when they are not let in there. */
async function machinesOf(session: SessionId, ctx: Ctx): Promise<Reference<typeof Machines> | undefined> {
	try {
		return await ctx.get(Machines, { workspace: session });
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden") return undefined;
		throw error;
	}
}
