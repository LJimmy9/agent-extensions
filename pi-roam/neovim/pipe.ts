// Copies bytes between a page's WebSocket and a Neovim's unix socket, both ways, unread. Each side waits for the other: a
// slow phone pauses Neovim's output instead of filling the server's memory, and a busy Neovim pauses the page's input.

import type { Socket } from "node:net";
import type { WebSocketHandle } from "@earendil-works/pi-roam/v1/server";

/** More than this on its way to the page pauses Neovim's side; below the other it goes on. */
const HIGH = 2 * 1024 * 1024;
const LOW = 512 * 1024;
/** A page that answers no ping for two of these is gone, and must not hold Neovim at its size. */
const PING_MS = 15_000;

/** What a page sent before its Neovim was reached, in order. */
export class Early {
	readonly #page: WebSocketHandle;
	readonly #held: Buffer[] = [];
	#to: ((bytes: Buffer) => void) | undefined;

	constructor(page: WebSocketHandle) {
		this.#page = page;
		page.on("message", (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
			if (!isBinary) return;
			const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
			if (this.#to === undefined) this.#held.push(bytes);
			else this.#to(bytes);
		});
	}

	/** Gives `to` what was held, then everything as it comes. */
	flow(to: (bytes: Buffer) => void): void {
		this.#to = to;
		for (const bytes of this.#held.splice(0)) to(bytes);
	}

	get page(): WebSocketHandle {
		return this.#page;
	}
}

/** Joins the two until one closes; `ended` is called once Neovim closed its side. */
export function pipe(early: Early, nvim: Socket, ended: () => void): void {
	const { page } = early;
	nvim.setNoDelay?.(true);
	nvim.on("data", (bytes) => {
		page.send(bytes, { binary: true }, () => {
			if (nvim.isPaused() && page.bufferedAmount < LOW) nvim.resume();
		});
		if (page.bufferedAmount > HIGH) nvim.pause();
	});
	nvim.on("drain", () => page.resume());
	nvim.on("error", () => {});
	nvim.on("close", ended);
	early.flow((bytes) => {
		if (!nvim.writable) return;
		if (!nvim.write(bytes)) page.pause();
	});

	let heard = true;
	page.on("pong", () => {
		heard = true;
	});
	const pings = setInterval(() => {
		// A page whose input waits for Neovim can't be heard: its pong waits too.
		if (!heard && !page.isPaused) return page.terminate();
		heard = false;
		page.ping();
		// For the page, which sees no pings: silence tells it that the connection is dead.
		page.send("alive");
	}, PING_MS);
	page.once("close", () => {
		clearInterval(pings);
		nvim.destroy();
	});
	page.on("error", () => page.terminate());
}
