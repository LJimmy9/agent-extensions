// One pane's Neovim, without React: asks the server for a socket, mounts the UI on it, and keeps it connected. What the
// pane draws around the picture is told as one `EditorView`, a new object at each change.

import { handOver } from "./handover.ts";
import { CLOSE_DIED, CLOSE_QUIT, CLOSE_REFUSED, HELD_UP, type Opened } from "./own.ts";
import type { NeovimColors, NeovimEvent, NeovimUi, NeovimUiOptions } from "./ui/index.ts";

/** Why there is no Neovim, for good until the person does something. */
export type Refusal = Exclude<Opened, { kind: "ready" }> | { readonly kind: "refused"; readonly text: string };

/** What a try to open came to; `offline`: the server didn't answer, so it is tried again. */
export type Answer = Opened | Refusal | { readonly kind: "offline" };

export type EditorView = {
	readonly phase:
		| { readonly kind: "opening" }
		| { readonly kind: "live" }
		/** The connection went; it is being made again. */
		| { readonly kind: "lost" }
		| { readonly kind: "stopped"; readonly why: Refusal }
		/** Somebody quit it. */
		| { readonly kind: "ended" }
		/** It ended by itself, or was ended. */
		| { readonly kind: "died" };
	/** The phase lasts long enough that the person should be told. */
	readonly slow: boolean;
	/** The key row's Ctrl is held for the next key. */
	readonly ctrl: boolean;
	/** Text the browser didn't let onto the clipboard. */
	readonly copy: string | undefined;
	/** Neovim hasn't answered for a while: only its end may help. */
	readonly stuck: boolean;
	/** How many buffers are unsaved. */
	readonly unsaved: number;
};

export type EditorDeps = {
	/** Asks the server to open the Neovim and answers its socket's address. */
	readonly open: (life?: string) => Promise<Answer>;
	/** The same for a new Neovim in place of one that doesn't answer. */
	readonly renew: () => Promise<Answer>;
	readonly connect: (url: string) => WebSocket;
	readonly mount: (options: NeovimUiOptions) => NeovimUi;
	readonly colors: (element: HTMLElement) => NeovimColors;
	readonly takesKey: (event: KeyboardEvent) => boolean;
	readonly touch: boolean;
	/** The page is on the device Pi runs on. */
	readonly here: boolean;
	readonly label: string;
	/** Keeps the keyboard in the pane while no Neovim takes it. */
	readonly hold: () => void;
	/** Whether it is there. */
	readonly held: () => boolean;
	/** Whether it is there, or nowhere. */
	readonly holds: () => boolean;
	/** Neovim was quit, and nobody asked for another. `focused`: it had the keyboard. */
	readonly onEnded: (focused: boolean) => void;
	/** An event of the configuration's: `chat`, `leave`, `restart`. */
	readonly onHost: (name: string, payload: unknown) => void;
};

/** A quiet line shows only for a wait longer than this. */
const SLOW_MS = 400;
/** The waits before each new try; the last one stays. */
const RETRY_MS = [50, 250, 500, 1000, 2000, 4000];
/** The server says something every 15 seconds: silence this long is a dead connection. */
const SILENCE_MS = 40_000;
/** How long Neovim may take to say whether it quits, before and again after Ctrl+C; it may stand at a question. */
const QUIT_MS = 1500;
/** Between two looks at whether a Neovim takes keys again. */
const LOOK_MS = 100;
/** How long a Neovim just connected may take for its first answer. */
const FIRST_MS = 3000;

export class Editor {
	readonly #deps: EditorDeps;
	readonly #element: HTMLElement;
	readonly #listeners = new Set<() => void>();
	#view: EditorView = {
		phase: { kind: "opening" },
		slow: false,
		ctrl: false,
		copy: undefined,
		stuck: false,
		unsaved: 0,
	};
	#ui: NeovimUi | undefined;
	/** Counts the tries: a late answer of an older one changes nothing. */
	#attempt = 0;
	#failures = 0;
	#retry: ReturnType<typeof setTimeout> | undefined;
	#slow: ReturnType<typeof setTimeout> | undefined;
	#silence: ReturnType<typeof setTimeout> | undefined;
	#first: ReturnType<typeof setTimeout> | undefined;
	#shown = true;
	/** The keyboard is meant for this Neovim, once there is one to take it. */
	#wantsFocus = false;
	/** The pane kept the keyboard meanwhile: who took it from there keeps it. */
	#held = false;
	/** The Neovim whose picture this is: another one in its place isn't shown without a word. */
	#life: string | undefined;
	#giveUp: (() => void) | undefined;
	#wanted: string | undefined;
	#restarting = false;
	#disposed = false;

	constructor(element: HTMLElement, deps: EditorDeps) {
		this.#element = element;
		this.#deps = deps;
		window.addEventListener("online", this.#now);
		document.addEventListener("visibilitychange", this.#now);
		this.#patient();
		void this.#open();
	}

	readonly subscribe = (changed: () => void): (() => void) => {
		this.#listeners.add(changed);
		return () => this.#listeners.delete(changed);
	};

	readonly view = (): EditorView => this.#view;

	get focused(): boolean {
		return this.#ui?.focused ?? false;
	}

	/** Gives it the keyboard, now or as soon as it is there and shown. */
	focus(): void {
		this.#wantsFocus = true;
		this.#giveUp = handOver({
			focus: () => {
				if (this.#ui === undefined) this.#hold();
				else this.#ui.focus();
			},
			has: () => (this.#ui === undefined ? this.#deps.held() : this.focused),
		});
	}

	#hold(): void {
		this.#held = true;
		this.#deps.hold();
	}

	input(keys: string): void {
		this.#ui?.input(keys);
	}

	holdCtrl(on: boolean): void {
		this.#ui?.holdCtrl(on);
	}

	setColors(): void {
		this.#ui?.setColors(this.#deps.colors(this.#element));
	}

	setShown(shown: boolean): void {
		this.#shown = shown;
		this.#ui?.setShown(shown);
		// What is hidden takes no focus: one asked for meanwhile comes now.
		if (shown && this.#wantsFocus && !this.focused && this.#ui !== undefined) this.focus();
	}

	/** Opens the file or folder at `path`, now or once connected. */
	edit(path: string): void {
		this.#wanted = path;
		if (this.#view.phase.kind === "live") this.#editWanted();
	}

	copied(): void {
		this.#tell({ copy: undefined });
	}

	/** Another look after a refusal, or a new Neovim after the last one ended. */
	again(): void {
		this.#anew(() => this.#deps.open());
	}

	/** Ends the Neovim that doesn't answer and starts a new one in its place. */
	renew(): void {
		this.#anew(this.#deps.renew);
	}

	#anew(ask: () => Promise<Answer>): void {
		this.#life = undefined;
		// What the old one still says, also that it lost the keyboard, no longer counts.
		this.#attempt++;
		this.#failures = 0;
		this.#takeDown(false);
		this.#tell({ copy: undefined, ctrl: false, unsaved: 0 });
		this.#phase({ kind: "opening" });
		void this.#open(ask);
	}

	/**
	 * Ends Neovim and starts a new one in its place. Answers how many files are unsaved (then nothing happens), and
	 * undefined when Neovim didn't answer, not even after Ctrl+C; the view says so then, until it does.
	 */
	async restart(): Promise<number | undefined> {
		const ui = this.#ui;
		if (ui === undefined || this.#view.phase.kind !== "live") {
			this.again();
			return 0;
		}
		// First: its end may be here before its answer.
		this.#restarting = true;
		const ask = () =>
			ui.lua(`if vim.fn.${HELD_UP} == "" then return require("pi.host").quit() end`).then(
				(unsaved) => (typeof unsaved === "number" ? unsaved : undefined),
				// The connection ended under the question: it quit.
				() => (this.#ui === ui ? undefined : 0),
			);
		const asked = ask();
		if ((await within(asked, QUIT_MS)) === undefined) ui.input("<C-c>");
		// A question Neovim hasn't come to yet still waits there; one it took while held up is asked again.
		const answer = asked.then(async (unsaved) => {
			let now = unsaved;
			for (const until = Date.now() + QUIT_MS; now === undefined && Date.now() < until; now = await ask())
				await sleep(LOOK_MS);
			return now;
		});
		void answer.then((unsaved) => {
			// It may come late, with the person long told: a Neovim that then quits is still restarted.
			if (this.#ui !== ui) return;
			if (unsaved !== 0) this.#restarting = false;
			if (unsaved !== undefined) this.#tell({ stuck: false });
		});
		const unsaved = await within(answer, QUIT_MS);
		if (unsaved === undefined && this.#ui === ui) {
			this.#tell({ stuck: true });
			void this.#watch(ui);
		}
		return unsaved;
	}

	dispose(): void {
		this.#disposed = true;
		this.#giveUp?.();
		this.#attempt++;
		window.removeEventListener("online", this.#now);
		document.removeEventListener("visibilitychange", this.#now);
		for (const timer of [this.#retry, this.#slow, this.#silence, this.#first]) clearTimeout(timer);
		this.#ui?.dispose();
		this.#ui = undefined;
		this.#listeners.clear();
	}

	async #open(ask = () => this.#deps.open(this.#life)): Promise<void> {
		clearTimeout(this.#retry);
		this.#retry = undefined;
		const attempt = ++this.#attempt;
		const answer = await ask();
		if (attempt !== this.#attempt) return;
		if (answer.kind === "offline") return this.#later();
		if (answer.kind === "over") return this.#over(answer.quit);
		if (answer.kind !== "ready") return this.#stop({ kind: "stopped", why: answer });
		this.#life = answer.life;
		const socket = this.#deps.connect(answer.url);
		// Any word of the server's, also what isn't for the UI.
		socket.addEventListener("message", () => attempt === this.#attempt && this.#heard());
		const { takesKey, touch, label } = this.#deps;
		const here = this.#deps.here && answer.here;
		this.#ui = this.#deps.mount({
			element: this.#element,
			socket,
			colors: this.#deps.colors(this.#element),
			touch,
			here,
			label,
			takesKey,
			onEvent: (event) => attempt === this.#attempt && this.#onEvent(event),
		});
		if (!this.#shown) this.#ui.setShown(false);
		this.#heard();
		this.#expect(this.#ui, socket);
		if (this.#held && !this.#deps.holds()) this.#wantsFocus = false;
		this.#held = false;
		if (this.#wantsFocus) this.focus();
	}

	/** Tells the person when the Neovim just connected takes no keys: one that hangs still takes connections. */
	#expect(ui: NeovimUi, socket: WebSocket): void {
		socket.addEventListener("open", () => {
			if (this.#ui !== ui) return;
			this.#first = setTimeout(() => this.#tell({ stuck: true }), FIRST_MS);
		});
		void this.#watch(ui);
	}

	/** Until this Neovim takes keys: then nothing is stuck. */
	async #watch(ui: NeovimUi): Promise<void> {
		while (this.#ui === ui) {
			const free = await ui.lua(`return vim.fn.${HELD_UP} == ""`).catch(() => true);
			if (this.#ui !== ui) return;
			if (free) {
				clearTimeout(this.#first);
				this.#tell({ stuck: false });
				return;
			}
			await sleep(LOOK_MS);
		}
	}

	#onEvent(event: NeovimEvent): void {
		switch (event.kind) {
			case "ready":
				this.#failures = 0;
				this.#phase({ kind: "live" });
				this.#editWanted();
				break;
			case "focus":
				this.#wantsFocus = event.focused;
				break;
			case "ctrl":
				this.#tell({ ctrl: event.held });
				break;
			case "copy-blocked":
				this.#tell({ copy: event.text });
				break;
			case "host":
				if (event.name === "state")
					this.#tell({ unsaved: Number((event.payload as { unsaved?: unknown }).unsaved) || 0 });
				else this.#deps.onHost(event.name, event.payload);
				break;
			case "closed":
				this.#closed(event.code);
				break;
		}
	}

	#closed(code: number): void {
		this.#attempt++;
		clearTimeout(this.#silence);
		this.#wantsFocus = this.focused;
		if (code === CLOSE_REFUSED) {
			this.#stop({ kind: "stopped", why: { kind: "noUse" } });
			return;
		}
		if (code !== CLOSE_QUIT && code !== CLOSE_DIED) {
			this.#later();
			return;
		}
		if (this.#restarting) {
			this.#restarting = false;
			this.#life = undefined;
			this.#takeDown(true);
			this.#phase({ kind: "opening" });
			void this.#open();
			return;
		}
		this.#over(code === CLOSE_QUIT);
	}

	#over(quit: boolean): void {
		// The keyboard may meanwhile have been the pane's own.
		const focused = this.focused || (this.#held && this.#deps.holds());
		this.#stop({ kind: quit ? "ended" : "died" });
		if (quit) this.#deps.onEnded(focused);
	}

	/** Tries again after a while, the last picture staying in sight. */
	#later(): void {
		this.#takeDown(true);
		if (this.#view.phase.kind === "live") this.#phase({ kind: "lost" });
		this.#retry = setTimeout(() => void this.#open(), RETRY_MS[Math.min(this.#failures++, RETRY_MS.length - 1)]);
	}

	/** Back on the net, or back on the screen: no reason to wait any longer. */
	readonly #now = (): void => {
		if (this.#retry === undefined || document.hidden) return;
		this.#failures = 0;
		void this.#open();
	};

	#stop(phase: EditorView["phase"]): void {
		this.#takeDown(false);
		this.#tell({ unsaved: 0, copy: undefined, ctrl: false });
		this.#phase(phase);
	}

	#takeDown(keepPicture: boolean): void {
		clearTimeout(this.#silence);
		clearTimeout(this.#first);
		this.#restarting = false;
		const ui = this.#ui;
		this.#ui = undefined;
		// Before its field goes: the page would give the keyboard to nobody, and what is typed on to anybody.
		if (ui?.focused) this.#hold();
		ui?.dispose({ keepPicture });
		if (!keepPicture) this.#element.replaceChildren();
		this.#tell({ stuck: false });
	}

	#heard(): void {
		clearTimeout(this.#silence);
		this.#silence = setTimeout(() => this.#closed(0), SILENCE_MS);
	}

	#editWanted(): void {
		const path = this.#wanted;
		if (path === undefined || this.#ui === undefined) return;
		this.#wanted = undefined;
		this.#ui.lua(`require("pi.host").open(...)`, { path }).catch((error: unknown) => {
			if (!this.#disposed) console.warn("Neovim didn't open the file:", error);
		});
	}

	#phase(phase: EditorView["phase"]): void {
		clearTimeout(this.#slow);
		this.#tell({ phase, slow: false });
		if (phase.kind === "opening" || phase.kind === "lost") this.#patient();
	}

	#patient(): void {
		clearTimeout(this.#slow);
		this.#slow = setTimeout(() => this.#tell({ slow: true }), SLOW_MS);
	}

	#tell(change: Partial<EditorView>): void {
		const next = { ...this.#view, ...change };
		if ((Object.keys(change) as (keyof EditorView)[]).every((key) => next[key] === this.#view[key])) return;
		this.#view = next;
		for (const listener of this.#listeners) listener();
	}
}

/** What `answer` comes to, or undefined when it takes longer than `ms`. */
function within<T>(answer: Promise<T>, ms: number): Promise<T | undefined> {
	return Promise.race([answer, new Promise<undefined>((resolve) => setTimeout(resolve, ms))]);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
