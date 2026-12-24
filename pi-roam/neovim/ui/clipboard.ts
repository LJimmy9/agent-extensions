// The browser's clipboard, read for a put. Reading it is the caller's to justify: a key the person just pressed.
//
// Only where the browser remembers its answer (Chrome and those made of it). Firefox and Safari know no such permission:
// they would want a click on "Paste" for every single `p`.

/** Larger than this it isn't handed over: the server ends a connection that sends 16 MB at once. */
const MAX = 4 * 1024 * 1024;

/** The person was asked since the page was loaded. Whatever they did with the question, `p` doesn't bring it again. */
let asked = false;

export class Clipboard {
	/** Its text as far as this page knows: what it read, wrote or was pasted. */
	known: string | undefined;
	#permission: PermissionStatus | undefined;
	#reading = false;

	/** Looks up what the browser allows, which neither reads nor asks. */
	async watch(signal: AbortSignal): Promise<void> {
		if (navigator.clipboard?.readText === undefined) return;
		try {
			const permission = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
			// Some browsers keep `state` up to date only for somebody who listens.
			permission.addEventListener("change", () => undefined, { signal });
			this.#permission = permission;
		} catch {
			// No such permission here.
		}
	}

	/** Whether `read` has a chance, or a question to ask. */
	get readable(): boolean {
		const state = this.#permission?.state;
		return !this.#reading && (state === "granted" || (state === "prompt" && !asked));
	}

	/** Its text; undefined when there is none, or when the browser first asks the person. */
	async read(): Promise<string | undefined> {
		if (!this.readable) return undefined;
		const asks = this.#permission?.state === "prompt";
		if (asks) asked = true;
		this.#reading = true;
		const reading = navigator.clipboard
			.readText()
			.catch(() => "")
			.finally(() => {
				this.#reading = false;
			});
		// The answer may take minutes: it counts from the next `p` on, and this text is dropped.
		if (asks) return undefined;
		const text = await reading;
		return text === "" || text.length > MAX ? undefined : text;
	}
}
