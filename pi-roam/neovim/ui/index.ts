// A page as a Neovim UI: mounts into an empty box and speaks MessagePack-RPC over a WebSocket. Plain TypeScript and DOM;
// all styles are set on the elements, so it needs no style sheet and passes a strict content policy.
//
// Nothing here waits for Neovim: it may stand at a prompt and answer much later. Pictures are drawn as they come, and
// keys go out as they are pressed. The exceptions are a paste and a put (`p`), see `#inOrder` and `#put`.

import { Clipboard } from "./clipboard.ts";
import { Screen } from "./draw.ts";
import { Grid } from "./grid.ts";
import { Field, typed, withCtrl } from "./keys.ts";
import { Pointer } from "./pointer.ts";
import { Rpc } from "./rpc.ts";

/** The page's colours, "#rrggbb" and opaque. */
export interface NeovimColors {
	readonly dark: boolean;
	readonly bg: string;
	readonly fg: string;
	readonly muted: string;
	readonly faint: string;
	readonly surface: string;
	readonly raised: string;
	readonly border: string;
	readonly selection: string;
	readonly accent: string;
	readonly negative: string;
	readonly warning: string;
	readonly positive: string;
	readonly info: string;
	readonly comment: string;
	readonly keyword: string;
	readonly string: string;
	readonly func: string;
	readonly type: string;
	readonly number: string;
	readonly variable: string;
	readonly punctuation: string;
}

export type NeovimEvent =
	/** The first picture is drawn. */
	| { readonly kind: "ready" }
	| { readonly kind: "focus"; readonly focused: boolean }
	/** The held Ctrl of a phone's key row was set or used up. */
	| { readonly kind: "ctrl"; readonly held: boolean }
	/** `rpcnotify(channel, "pi", name, payload)`, all but "clipboard". */
	| { readonly kind: "host"; readonly name: string; readonly payload: unknown }
	/** The browser refused the clipboard: only a press on a button may write `text` now. */
	| { readonly kind: "copy-blocked"; readonly text: string }
	/** The socket closed. */
	| { readonly kind: "closed"; readonly code: number };

export interface NeovimUiOptions {
	/** An empty box, or one with the picture a UI kept (`dispose`). Filled to its edges; its size is followed. */
	readonly element: HTMLElement;
	/** MessagePack-RPC both ways; may still be connecting. */
	readonly socket: WebSocket;
	readonly colors: NeovimColors;
	/** A phone or a tablet: an on-screen keyboard, no hover. */
	readonly touch: boolean;
	/** The page and Neovim are on one machine. */
	readonly here: boolean;
	/** The field's accessible name. */
	readonly label: string;
	/** Whether the page keeps this key. */
	takesKey(event: KeyboardEvent): boolean;
	onEvent(event: NeovimEvent): void;
}

export interface NeovimUi {
	readonly focused: boolean;
	focus(): void;
	/** Sends keys in `nvim_input` notation. */
	input(keys: string): void;
	/** Sends the next key with Ctrl. */
	holdCtrl(on: boolean): void;
	paste(text: string): void;
	/** Also measures the font again: a new look may bring another. */
	setColors(colors: NeovimColors): void;
	/** False: Neovim no longer counts this page's size. The last picture stays until the next one is complete. */
	setShown(shown: boolean): void;
	lua(code: string, ...args: unknown[]): Promise<unknown>;
	/**
	 * Leaves Neovim running and takes everything down. With `keepPicture` the last picture stays in the element, dead,
	 * until a UI mounted there has drawn its own, or until the element is emptied.
	 */
	dispose(options?: { readonly keepPicture?: boolean }): void;
}

export function mountNeovim(options: NeovimUiOptions): NeovimUi {
	return new Mounted(options);
}

/** The mark of a picture left by `dispose`. */
const KEPT = "data-neovim-kept";

/** Finds this page's channel by the mark it gave itself, so that attaching costs one way, not a question first. */
const ATTACH = `
local page, options = ...
for _, each in ipairs(vim.api.nvim_list_chans()) do
	local client = each.client
	if client and client.attributes and client.attributes.page == page then options.channel = each.id end
end
local ok, problem = pcall(function() require("pi.host").attach(options) end)
local scroll = vim.o.mousescroll
return {
	channel = options.channel,
	rows = tonumber(scroll:match("ver:(%d+)")) or 3,
	cols = tonumber(scroll:match("hor:(%d+)")) or 6,
	problem = not ok and tostring(problem) or nil,
}`;

/** Pieces of a large paste, in UTF-16 units: small enough for any socket's limit on one message. */
const PIECE = 32 * 1024;
/** Keys wait this long at most for a paste to be in: at a prompt Neovim answers only after them. */
const PASTE_WAIT_MS = 1000;
/** A `p` waits this long at most for the clipboard, then puts what Neovim has. */
const PUT_WAIT_MS = 500;
/** Until Neovim has taken the keys before a `p`, it is asked this often whether it waits for another one. */
const ASK_MS = 10;
/** While a pane is dragged to another size, Neovim gets a new one this often. */
const RESIZE_MS = 60;
/** The first picture waits this long at most for the page's font, so that it isn't drawn twice. */
const FONT_WAIT_MS = 150;

/** The modes in which letters are commands. */
const COMMANDS = /^(normal|visual|operator|visual_select)$/;
/** What may stand between the last command and the `p` of a put. */
const BEFORE_PUT = /^(?:[1-9]\d*)?[g[\]z]?$/;

/** Calls the configuration's own module, which a Neovim started without it lacks. */
const HOST = `local name, value = ...
local ok, host = pcall(require, "pi.host")
if ok then return host[name](value) end`;

class Mounted implements NeovimUi {
	readonly #options: NeovimUiOptions;
	readonly #root: HTMLElement;
	readonly #grid = new Grid();
	readonly #screen: Screen;
	readonly #field: Field;
	readonly #pointer: Pointer;
	readonly #rpc: Rpc;
	readonly #composed: HTMLElement;
	#composition = { text: "", caret: 0 };
	readonly #gauge: HTMLElement;
	readonly #sizes: ResizeObserver;
	readonly #stop = new AbortController();
	#kept: Element[] = [];
	/** Messages made before the socket was open. */
	#early: Uint8Array<ArrayBuffer>[] = [];
	#colors: NeovimColors;
	#shown = true;
	#fontReady = false;
	/** The size Neovim was told, undefined while it isn't attached. */
	#told: { cols: number; rows: number } | undefined;
	#greeted: Promise<number | undefined> | undefined;
	#toldAt = 0;
	#resizing: ReturnType<typeof setTimeout> | undefined;
	#again: ReturnType<typeof setTimeout> | undefined;
	#tries = 0;
	#frame = 0;
	#ready = false;
	#focused = false;
	#ctrl = false;
	#turn = { rows: 3, cols: 6 };
	#pasting = 0;
	readonly #clipboard = new Clipboard();
	/** The `p` that waits for the clipboard. */
	#putting: object | undefined;
	/** The count or the "g" typed before a `p`, not sent yet: Neovim takes no text while it waits for the key after it. */
	#before: { keys: string } | undefined;
	/** Neovim was just told to leave its mode, and the picture still shows the old one. */
	#leaving = false;
	/** What waits for a paste or a put, in order. */
	#held: (() => void)[] = [];
	#holding: ReturnType<typeof setTimeout> | undefined;
	#disposed = false;

	constructor(options: NeovimUiOptions) {
		this.#options = options;
		this.#colors = options.colors;
		const { element, socket } = options;
		if (getComputedStyle(element).position === "static") element.style.position = "relative";
		this.#kept = [...element.querySelectorAll(`:scope > [${KEPT}]`)];

		this.#root = document.createElement("div");
		this.#root.dataset.neovim = "";
		this.#screen = new Screen(this.#root, this.#grid, { fg: options.colors.fg, bg: options.colors.bg });
		this.#composed = document.createElement("div");
		this.#gauge = document.createElement("div");
		// As wide as a hundred letters: its size tells when the font changed.
		this.#gauge.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;left:0;top:0";
		this.#gauge.textContent = "0".repeat(100);
		this.#gauge.setAttribute("aria-hidden", "true");
		const mac = /Mac|iPhone|iPad/.test(navigator.platform);
		this.#field = new Field({
			touch: options.touch,
			mac,
			label: options.label,
			takesKey: (event) => options.takesKey(event),
			input: (keys) => this.#keys(keys),
			text: (text, pressed) => (pressed && this.#mayPut(text)) || this.#text(text),
			paste: (text) => this.paste(text),
			focused: (focused) => this.#focusChanged(focused),
			composing: (text, caret) => {
				this.#composition = { text, caret };
				this.#compose();
			},
			signal: this.#stop.signal,
		});
		this.#root.append(this.#gauge, this.#composed, this.#field.element);
		// Last, over a picture that was kept: it is the same until this one's first is drawn.
		for (const each of this.#kept) this.#root.append(each);
		element.append(this.#root);

		this.#pointer = new Pointer(this.#root, {
			mac,
			mouse: () => this.#grid.mouse,
			moves: () => this.#grid.mouseMoves && !options.touch,
			cellAt: (x, y) => this.#screen.cellAt(x, y),
			cell: () => ({ height: this.#screen.metrics?.row ?? 20, width: this.#screen.metrics?.cell ?? 8 }),
			turn: () => this.#turn,
			send: (...args) => {
				this.#field.reset();
				this.#inOrder(() => this.#rpc.notify("nvim_input_mouse", [args[0], args[1], args[2], 0, args[3], args[4]]));
			},
			focus: () => this.focus(),
		});

		this.#rpc = new Rpc({
			send: (bytes) => {
				if (socket.readyState === WebSocket.OPEN) socket.send(bytes);
				else if (socket.readyState === WebSocket.CONNECTING) this.#early.push(bytes);
			},
			notified: (method, params) => this.#notified(method, params),
			broken: (error) => {
				console.error("Neovim's answer could not be read:", error);
				socket.close(4400, "unreadable");
			},
		});
		const { signal } = this.#stop;
		if (!options.here && !options.touch) void this.#clipboard.watch(signal);
		socket.binaryType = "arraybuffer";
		socket.addEventListener(
			"message",
			({ data }) => data instanceof ArrayBuffer && this.#rpc.receive(new Uint8Array(data)),
			{ signal },
		);
		socket.addEventListener("open", () => this.#opened(), { signal });
		socket.addEventListener(
			"close",
			({ code }) => {
				this.#rpc.close();
				this.#told = undefined;
				options.onEvent({ kind: "closed", code });
			},
			{ signal },
		);

		this.#sizes = new ResizeObserver(() => this.#measure());
		this.#sizes.observe(this.#root);
		this.#sizes.observe(this.#gauge);
		// A letter that was drawn in another font until its file came.
		document.fonts.addEventListener("loadingdone", () => this.#fontsCame(), { signal });
		this.#followPixels();
		this.#screen.measure();
		this.#awaitFont();
		if (socket.readyState === WebSocket.OPEN) this.#opened();
	}

	get focused(): boolean {
		return this.#focused;
	}

	focus(): void {
		// A phone brings the field into view above its keyboard, but not one focused with `preventScroll`.
		this.#field.element.focus(this.#options.touch ? undefined : { preventScroll: true });
	}

	input(keys: string): void {
		this.#field.reset();
		this.#keys(keys);
	}

	#keys(keys: string): void {
		const held = this.#spendCtrl() ? withCtrl(keys) : undefined;
		if (/^<(Esc|C-\[|C-c)>$/.test(keys) || (keys === "<CR>" && this.#grid.mode.name.startsWith("cmdline")))
			this.#leaving = true;
		this.#inOrder(() => this.#rpc.notify("nvim_input", [held ?? keys]));
	}

	#text(text: string): void {
		const held = this.#ctrl ? withCtrl(text) : undefined;
		if (held === undefined) this.#keys(typed(text));
		else {
			this.#spendCtrl();
			this.#field.reset();
			this.#inOrder(() => this.#rpc.notify("nvim_input", [held]));
		}
	}

	holdCtrl(on: boolean): void {
		if (this.#ctrl === on) return;
		this.#ctrl = on;
		this.#options.onEvent({ kind: "ctrl", held: on });
	}

	#spendCtrl(): boolean {
		const held = this.#ctrl;
		if (held) this.holdCtrl(false);
		return held;
	}

	paste(text: string): void {
		if (text === "") return;
		this.#sendBefore();
		if (this.#putting !== undefined) {
			this.#held.push(() => this.paste(text));
			return;
		}
		// For `p`. Only a paste or a put may bring the clipboard: Neovim may run elsewhere, or be shared.
		if (!this.#options.here) this.#host("clipboard", text);
		this.#clipboard.known = text;
		const pieces: string[] = [];
		for (let at = 0; at < text.length; ) {
			let end = Math.min(text.length, at + PIECE);
			// Not through a pair: half a letter, or a line's end seen twice.
			if (end < text.length && (/[\ud800-\udbff]/.test(text[end - 1] as string) || text[end - 1] === "\r")) end--;
			pieces.push(text.slice(at, end));
			at = end;
		}
		this.#pasting++;
		const answers = pieces.map((piece, i) => {
			const phase = pieces.length === 1 ? -1 : i === 0 ? 1 : i === pieces.length - 1 ? 3 : 2;
			return this.#rpc.request("nvim_paste", [piece, true, phase]);
		});
		this.#hold(PASTE_WAIT_MS);
		void Promise.allSettled(answers).then(() => {
			this.#pasting--;
			if (this.#pasting === 0 && this.#putting === undefined) this.#release();
		});
	}

	/**
	 * A key the person pressed: whether it is a `p` or `P`, or may lead to one, and is seen to here. A `p` right behind
	 * a paste or another put needs no clipboard of its own.
	 */
	#mayPut(key: string): boolean {
		if (this.#holding !== undefined || !this.#clipboard.readable || this.#told === undefined) return false;
		if (!COMMANDS.test(this.#grid.mode.name) && !this.#leaving) return false;
		const keys = (this.#before?.keys ?? "") + key;
		if (key === "p" || key === "P") {
			this.#before = undefined;
			void this.#put(keys);
			return true;
		}
		if (!BEFORE_PUT.test(keys)) return false;
		if (this.#before !== undefined) this.#before.keys = keys;
		else void this.#keepBefore(keys);
		return true;
	}

	/** Keeps the keys that may lead to a put, unless Neovim takes them for something else. */
	async #keepBefore(keys: string): Promise<void> {
		const before = { keys };
		this.#before = before;
		const waiting = () => this.#before === before;
		const limit = setTimeout(() => waiting() && this.#sendBefore(), PUT_WAIT_MS);
		const fits = await this.#puts(keys, waiting);
		clearTimeout(limit);
		if (!fits && waiting()) this.#sendBefore();
	}

	#sendBefore(): void {
		const before = this.#before;
		this.#before = undefined;
		if (before !== undefined) this.#rpc.notify("nvim_input", [before.keys]);
	}

	/**
	 * Hands Neovim the clipboard, then the `p`. This is the only place that reads it: once for a key pressed in this
	 * page, and only when Neovim says that the key is a put and that its own text may not be the newest.
	 */
	async #put(keys: string): Promise<void> {
		const put = {};
		this.#putting = put;
		this.#held.push(() => this.#rpc.notify("nvim_input", [keys]));
		this.#hold(PUT_WAIT_MS);
		const waiting = () => this.#putting === put;
		if ((await this.#puts(keys, waiting)) && waiting() && this.#focused) {
			const text = await this.#clipboard.read();
			if (waiting() && text !== undefined && text !== this.#clipboard.known)
				await this.#ask("copied", text).then(
					() => {
						this.#clipboard.known = text;
					},
					() => undefined,
				);
		}
		if (waiting()) this.#release();
	}

	/** Whether Neovim would put the clipboard at these keys. While it waits for the key of an "f" it can't say: no. */
	async #puts(keys: string, waiting: () => boolean): Promise<boolean> {
		let answer: boolean | undefined;
		const asked = this.#ask("puts", keys).then(
			(puts) => {
				answer = puts === true;
			},
			() => {
				answer = false;
			},
		);
		while (answer === undefined && waiting()) {
			const mode = await this.#rpc.request("nvim_get_mode", []).catch(() => ({ blocking: true }));
			if (answer === undefined && (mode as { blocking?: boolean }).blocking) return false;
			await Promise.race([asked, new Promise((done) => setTimeout(done, ASK_MS))]);
		}
		return answer ?? false;
	}

	/** Neovim reads keys ahead of everything else, so one typed after a paste would land before it: it waits. */
	#inOrder(send: () => void): void {
		this.#sendBefore();
		if (this.#holding !== undefined) this.#held.push(send);
		else send();
	}

	#hold(ms: number): void {
		clearTimeout(this.#holding);
		this.#holding = setTimeout(() => this.#release(), ms);
	}

	/** Sends what waited, up to a paste among it. */
	#release(): void {
		clearTimeout(this.#holding);
		this.#holding = undefined;
		this.#putting = undefined;
		while (this.#holding === undefined && this.#held.length > 0) this.#held.shift()?.();
	}

	setColors(colors: NeovimColors): void {
		this.#colors = colors;
		this.#screen.fallback = { fg: colors.fg, bg: colors.bg };
		if (this.#greeted !== undefined) this.#host("theme", colors);
		this.#screen.forget();
		this.#measure();
		this.#drawSoon();
	}

	setShown(shown: boolean): void {
		if (this.#shown === shown) return;
		this.#shown = shown;
		if (shown) {
			this.#measure();
			return;
		}
		clearTimeout(this.#resizing);
		this.#resizing = undefined;
		if (this.#told !== undefined) this.#rpc.notify("nvim_ui_detach", []);
		this.#told = undefined;
	}

	lua(code: string, ...args: unknown[]): Promise<unknown> {
		return this.#rpc.request("nvim_exec_lua", [code, args]);
	}

	dispose({ keepPicture = false }: { readonly keepPicture?: boolean } = {}): void {
		if (this.#disposed) return;
		this.#disposed = true;
		const { socket, element } = this.#options;
		if (this.#told !== undefined) this.#rpc.notify("nvim_ui_detach", []);
		this.#stop.abort();
		this.#rpc.close();
		if (socket.readyState <= WebSocket.OPEN) socket.close();
		this.#pointer.stop();
		this.#sizes.disconnect();
		cancelAnimationFrame(this.#frame);
		clearTimeout(this.#resizing);
		clearTimeout(this.#holding);
		clearTimeout(this.#again);
		this.#held = [];
		this.#before = undefined;
		this.#putting = undefined;
		this.#field.element.remove();
		this.#gauge.remove();
		this.#composed.remove();
		const root = this.#root;
		if (keepPicture && (this.#ready || this.#kept.length > 0)) {
			// One that never drew hands on the picture it was itself given.
			const picture = this.#ready ? root : (this.#kept[0] as HTMLElement);
			picture.setAttribute(KEPT, "");
			picture.removeAttribute("data-neovim");
			picture.setAttribute("aria-hidden", "true");
			picture.style.pointerEvents = "none";
			for (const each of picture.querySelectorAll("[data-neovim-row]")) each.removeAttribute("data-neovim-row");
			for (const each of picture.querySelectorAll("[data-neovim-cursor]")) each.remove();
			if (picture !== root) element.append(picture);
			else return;
		}
		root.remove();
	}

	#ask(name: string, value: unknown): Promise<unknown> {
		return this.lua(HOST, name, value);
	}

	#host(name: string, value: unknown): void {
		void this.#ask(name, value).catch(
			(error: Error) =>
				this.#disposed || this.#told === undefined || console.warn(`Neovim, ${name}: ${error.message}`),
		);
	}

	#opened(): void {
		this.#sync();
		const early = this.#early;
		this.#early = [];
		// What was asked before comes after the greeting, which the configuration needs first.
		for (const bytes of early) this.#options.socket.send(bytes);
	}

	/** Attaches, or tells the new size: once the socket is open, the pane is shown and has room. */
	#sync(): void {
		const { metrics } = this.#screen;
		if (this.#disposed || !this.#shown || metrics === undefined || this.#options.socket.readyState !== WebSocket.OPEN)
			return;
		this.#greet();
		if (!this.#fontReady) return;
		const { cols, rows } = metrics;
		const told = this.#told;
		if (told === undefined) {
			this.#told = { cols, rows };
			this.#toldAt = performance.now();
			this.#rpc
				.request("nvim_ui_attach", [cols, rows, { rgb: true, ext_linegrid: true }])
				.catch((error: Error) => this.#disposed || console.error(`Neovim didn't take this page: ${error.message}`));
			if (this.#focused) this.#rpc.notify("nvim_ui_set_focus", [true]);
			if (!this.#ready) this.#leavePrompt();
			return;
		}
		if (told.cols === cols && told.rows === rows) return;
		const wait = this.#toldAt + RESIZE_MS - performance.now();
		if (wait > 0) {
			this.#resizing ??= setTimeout(() => {
				this.#resizing = undefined;
				this.#sync();
			}, wait);
			return;
		}
		this.#told = { cols, rows };
		this.#toldAt = performance.now();
		this.#rpc.notify("nvim_ui_try_resize", [cols, rows]);
	}

	/**
	 * At a prompt Neovim takes no new page until a key comes, or takes it and sends no rows ("Press ENTER"): a page just
	 * opened would stay empty. So the prompt is given up. The mode is the one thing Neovim tells at any time.
	 */
	#leavePrompt(): void {
		this.#rpc.request("nvim_get_mode", []).then(
			(mode) => {
				if (!this.#ready && (mode as { blocking?: boolean }).blocking) this.#rpc.notify("nvim_input", ["<Esc>"]);
			},
			() => undefined,
		);
	}

	/** Attached at such a prompt: once more, after it. */
	#attachAgain(): void {
		if (this.#again !== undefined || this.#told === undefined || this.#tries++ > 20) return;
		this.#rpc.notify("nvim_input", ["<Esc>"]);
		this.#again = setTimeout(() => {
			this.#again = undefined;
			if (this.#told === undefined || this.#grid.cols > 0) return;
			this.#rpc.notify("nvim_ui_detach", []);
			this.#told = undefined;
			this.#sync();
		}, 20);
	}

	/** Tells the configuration about this page, once. */
	#greet(): void {
		if (this.#greeted !== undefined) return;
		const page = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
		const { touch, here } = this.#options;
		this.#rpc.notify("nvim_set_client_info", ["pi-neovim", { major: 1 }, "ui", {}, { page }]);
		this.#greeted = this.lua(ATTACH, page, { colors: this.#colors, touch, here, icons: true }).then(
			(answer) => {
				const { channel, rows, cols, problem } = answer as {
					channel: number;
					rows: number;
					cols: number;
					problem?: string;
				};
				this.#turn = { rows, cols };
				if (problem !== undefined && !problem.includes("'pi.host' not found"))
					console.warn(`Neovim's configuration: ${problem}`);
				return channel;
			},
			() => undefined,
		);
	}

	#notified(method: string, params: readonly unknown[]): void {
		if (method === "redraw") {
			if (!this.#grid.redraw(params)) return;
			if (this.#grid.cols === 0) {
				this.#attachAgain();
				return;
			}
			const { name } = this.#grid.mode;
			this.#leaving = false;
			this.#field.commands(COMMANDS.test(name));
			// The first picture at once; after it, one a frame however many come.
			if (this.#ready) this.#drawSoon();
			else this.#draw();
			return;
		}
		if (method !== "pi") return;
		const [name, payload] = params;
		if (name === "clipboard") void this.#copy(String((payload as { text?: unknown } | null)?.text ?? ""));
		else this.#options.onEvent({ kind: "host", name: String(name), payload });
	}

	#drawSoon(): void {
		if (this.#frame !== 0 || this.#disposed) return;
		this.#frame = requestAnimationFrame(() => {
			this.#frame = 0;
			this.#draw();
		});
	}

	#draw(): void {
		// Half a picture is not shown: its flush asks again.
		if (!this.#grid.flushed || this.#disposed) return;
		this.#screen.draw(this.#focused);
		const { row, col } = this.#grid.cursor;
		const { left, top } = this.#screen.place(row, col);
		// An input method opens its window at the field.
		const { style } = this.#field.element;
		if (style.left !== `${left}px`) style.left = `${left}px`;
		if (style.top !== `${top}px`) style.top = `${top}px`;
		if (this.#composition.text !== "") this.#compose();
		if (this.#ready || !this.#grid.filled) return;
		this.#ready = true;
		for (const each of this.#kept) each.remove();
		this.#kept = [];
		this.#options.onEvent({ kind: "ready" });
	}

	#measure(): void {
		if (this.#disposed) return;
		if (this.#screen.measure()) this.#drawSoon();
		this.#sync();
	}

	#fontsCame(): void {
		this.#screen.forget();
		this.#measure();
		this.#drawSoon();
	}

	/** Holds the first picture back for a font that is still on its way, but not for long. */
	#awaitFont(): void {
		const font = this.#screen.metrics?.font;
		const go = () => {
			if (this.#fontReady) return;
			this.#fontReady = true;
			this.#measure();
		};
		if (font === undefined || document.fonts.check(font)) {
			this.#fontReady = true;
			return;
		}
		setTimeout(go, FONT_WAIT_MS);
		document.fonts.load(font).then(go, go);
	}

	/** Another screen or the browser's zoom: the same size in other pixels. */
	#followPixels(): void {
		const query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
		query.addEventListener(
			"change",
			() => {
				this.#followPixels();
				this.#measure();
			},
			{ once: true, signal: this.#stop.signal },
		);
	}

	#focusChanged(focused: boolean): void {
		if (this.#focused === focused || this.#disposed) return;
		this.#focused = focused;
		this.#screen.drawCursor(focused);
		if (this.#told !== undefined) this.#rpc.notify("nvim_ui_set_focus", [focused]);
		if (focused) {
			void this.#greeted?.then((channel) => channel !== undefined && this.#focused && this.#host("focus", channel));
		} else {
			this.holdCtrl(false);
			this.#sendBefore();
		}
		this.#options.onEvent({ kind: "focus", focused });
	}

	/** What an input method has so far, at the cursor, over the letters there; the cursor stands in it meanwhile. */
	#compose(): void {
		const { text, caret } = this.#composition;
		const box = this.#composed;
		const { metrics } = this.#screen;
		const shown = text !== "" && metrics !== undefined;
		this.#screen.covered = shown;
		this.#screen.drawCursor(this.#focused);
		if (!shown) {
			box.replaceChildren();
			box.style.cssText = "display:none";
			return;
		}
		const { row, col } = this.#grid.cursor;
		const { left, top } = this.#screen.place(row, col);
		const { fg, accent } = this.#colors;
		const wide = Math.max(2, metrics.pixel);
		const bar = document.createElement("div");
		const letters = document.createTextNode(text);
		box.replaceChildren(letters, bar);
		box.style.cssText =
			`position:absolute;pointer-events:none;box-sizing:border-box;left:0;top:${top}px;height:${metrics.row}px;` +
			`padding-right:${wide}px;white-space:pre;line-height:${metrics.row}px;color:${fg};background:${this.#root.style.background};` +
			`box-shadow:inset 0 -${Math.max(1, metrics.pixel)}px ${accent}`;
		const before = document.createRange();
		before.setStart(letters, 0);
		before.setEnd(letters, Math.min(caret, text.length));
		const at = caret === 0 ? 0 : before.getBoundingClientRect().width;
		const snapped = Math.round(at / metrics.pixel) * metrics.pixel;
		bar.style.cssText = `position:absolute;top:0;left:${snapped}px;width:${wide}px;height:100%;background:${this.#screen.cursorColor}`;
		bar.dataset.neovimComposing = "";
		// Near the right edge it moves left, so that its cursor stays in sight.
		const room = this.#root.clientWidth;
		const start = Math.min(left, room - Math.ceil(box.getBoundingClientRect().width));
		box.style.left = `${start >= 0 ? start : Math.min(0, room - snapped - wide)}px`;
	}

	/** Neovim yanked and has no clipboard of its own to put it on. */
	async #copy(text: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			this.#clipboard.known = text;
			return;
		} catch {
			// Refused, or a page without https, which has no `navigator.clipboard` at all.
		}
		if (this.#disposed) return;
		let copied = false;
		const field = this.#field.element;
		const onCopy = (event: ClipboardEvent) => {
			event.preventDefault();
			event.stopImmediatePropagation();
			event.clipboardData?.setData("text/plain", text);
			copied = true;
		};
		// The older way needs no permission, but a key press just before.
		field.ownerDocument.addEventListener("copy", onCopy, { capture: true });
		const done = document.execCommand("copy");
		field.ownerDocument.removeEventListener("copy", onCopy, { capture: true });
		if (copied && done) this.#clipboard.known = text;
		else this.#options.onEvent({ kind: "copy-blocked", text });
	}
}
