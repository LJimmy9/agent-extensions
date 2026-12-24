// The end of a job's output: what is kept once the call that started it has returned.

/** Keeps the last `maxLines` lines and `maxBytes` bytes of a stream. */
export class Tail {
	#text = "";
	#truncated = false;
	readonly #maxBytes: number;
	readonly #maxLines: number;

	constructor(maxBytes: number, maxLines: number) {
		this.#maxBytes = maxBytes;
		this.#maxLines = maxLines;
	}

	/** Adds `chunk`; `skipped`: the environment left out output before it. */
	push(chunk: string, skipped: boolean): void {
		if (skipped) this.#truncated = true;
		this.#text += chunk;
		// Cut only now and then, so a chatty command costs no cut per chunk.
		if (this.#text.length > 2 * this.#maxBytes + 4096) this.#cut();
	}

	/** What is kept now, and whether anything before it is gone. */
	read(): { readonly text: string; readonly truncated: boolean } {
		this.#cut();
		return { text: this.#text, truncated: this.#truncated };
	}

	#cut(): void {
		const kept = lastPart(this.#text, this.#maxBytes, this.#maxLines);
		if (kept.length < this.#text.length) this.#truncated = true;
		this.#text = kept;
	}
}

/** The end of `text` within `maxBytes` bytes and `maxLines` lines. */
export function lastPart(text: string, maxBytes: number, maxLines = Number.POSITIVE_INFINITY): string {
	let kept = text;
	const bytes = Buffer.from(kept);
	if (bytes.length > maxBytes) {
		let start = bytes.length - maxBytes;
		// Never inside a character: skip UTF-8 continuation bytes.
		while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
		kept = bytes.subarray(start).toString();
	}
	let at = kept.endsWith("\n") ? kept.length - 1 : kept.length;
	for (let lines = 0; lines < maxLines; lines++) {
		at = at <= 0 ? -1 : kept.lastIndexOf("\n", at - 1);
		if (at < 0) return kept;
	}
	return kept.slice(at + 1);
}
