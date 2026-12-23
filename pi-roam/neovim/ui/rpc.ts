// MessagePack-RPC over any pipe of bytes. Nothing here has a time limit: Neovim may keep an answer back for as long as
// it waits at a prompt, and only the end of the pipe ends a request that is still open.

import { Decoder, encode } from "./msgpack.ts";

/** What comes in besides answers, and where bytes go. */
export interface RpcPipe {
	send(bytes: Uint8Array<ArrayBuffer>): void;
	notified(method: string, params: readonly unknown[]): void;
	/** The bytes made no sense: nothing after them can be read. */
	broken(error: unknown): void;
}

interface Pending {
	readonly resolve: (value: unknown) => void;
	readonly reject: (error: Error) => void;
}

export class Rpc {
	readonly #pipe: RpcPipe;
	readonly #decoder = new Decoder();
	readonly #pending = new Map<number, Pending>();
	#next = 1;
	#closed = false;

	constructor(pipe: RpcPipe) {
		this.#pipe = pipe;
	}

	/** Asks for an answer; one that never comes fails when the pipe ends. */
	request(method: string, params: readonly unknown[]): Promise<unknown> {
		if (this.#closed) return Promise.reject(new Error("The connection to Neovim is closed."));
		const id = this.#next++;
		return new Promise((resolve, reject) => {
			this.#pending.set(id, { resolve, reject });
			this.#pipe.send(encode([0, id, method, params]));
		});
	}

	/** Tells Neovim something, wanting no answer. */
	notify(method: string, params: readonly unknown[]): void {
		if (!this.#closed) this.#pipe.send(encode([2, method, params]));
	}

	receive(chunk: Uint8Array): void {
		if (this.#closed) return;
		let messages: unknown[];
		try {
			messages = this.#decoder.push(chunk);
		} catch (error) {
			this.close();
			this.#pipe.broken(error);
			return;
		}
		for (const message of messages) if (Array.isArray(message)) this.#message(message);
	}

	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		const error = new Error("The connection to Neovim is closed.");
		for (const { reject } of this.#pending.values()) reject(error);
		this.#pending.clear();
	}

	#message(message: readonly unknown[]): void {
		const [type, second, third, fourth] = message;
		if (type === 2) this.#pipe.notified(String(second), Array.isArray(third) ? third : []);
		else if (type === 1) {
			const pending = this.#pending.get(second as number);
			this.#pending.delete(second as number);
			if (third === null || third === undefined) pending?.resolve(fourth);
			else pending?.reject(new Error(errorText(third)));
		} else if (type === 0) {
			// Neovim asks the page nothing; an answer keeps a mistaken rpcrequest from waiting for ever.
			this.#pipe.send(encode([1, second, `The page answers no requests ("${String(third)}").`, null]));
		}
	}
}

/** An answer's error: Neovim sends `[type, message]`. */
function errorText(error: unknown): string {
	if (Array.isArray(error)) return String(error[1]);
	return typeof error === "string" ? error : JSON.stringify(error);
}
