// Files of the page read once and kept, so the next picture needs no request. One that failed is asked for again; so is
// one not answered when a picture gave up waiting for it, whoever asked first.

export class Reads {
	readonly #known = new Map<string, Promise<string | undefined>>();
	readonly #open = new Set<string>();

	/** What `read` made of `url`, once for all who ask; until `signal` ends, an unanswered one is waited for. */
	get(url: string, signal: AbortSignal, read: () => Promise<string | undefined>): Promise<string | undefined> {
		let reading = this.#known.get(url);
		if (reading === undefined) {
			const now = read();
			reading = now;
			this.#known.set(url, now);
			this.#open.add(url);
			void now.then((text) => {
				if (this.#known.get(url) !== now) return;
				this.#open.delete(url);
				if (text === undefined) this.#known.delete(url);
			});
		}
		const waited = reading;
		if (this.#open.has(url))
			signal.addEventListener(
				"abort",
				() => {
					if (!this.#open.has(url) || this.#known.get(url) !== waited) return;
					this.#open.delete(url);
					this.#known.delete(url);
				},
				{ once: true },
			);
		return reading;
	}
}
