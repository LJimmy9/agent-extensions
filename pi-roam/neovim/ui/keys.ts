// The keyboard: a hidden text field, and browser keys in Neovim's words (`:help key-notation`).
//
// On a desktop a letter is sent at its `keydown`. macOS sends no text for a key that is held down (it waits for a choice
// of accents), so a held "j" would move only once if it were taken from the text. Input methods and dead keys mark their
// keys as their own; what they make is taken from the field. On a phone all text is taken from the field, as on-screen
// keyboards write, correct and delete there and tell no keys.

/** What a pressed key is to Neovim. */
export type Key =
	| { readonly kind: "keys"; readonly keys: string }
	/** A letter as typed: on a phone the field brings it. */
	| { readonly kind: "text"; readonly text: string }
	/** Not for Neovim, or not yet: the browser goes on with it. */
	| { readonly kind: "leave" };

/** The parts of a `KeyboardEvent` that matter. */
export interface Pressed {
	readonly key: string;
	readonly code: string;
	readonly keyCode?: number;
	readonly isComposing?: boolean;
	readonly shiftKey: boolean;
	readonly ctrlKey: boolean;
	readonly altKey: boolean;
	readonly metaKey: boolean;
	getModifierState?(name: string): boolean;
}

const LEAVE: Key = { kind: "leave" };

const NAMED: Readonly<Record<string, string>> = {
	Enter: "CR",
	Tab: "Tab",
	Escape: "Esc",
	Backspace: "BS",
	Delete: "Del",
	Insert: "Insert",
	Home: "Home",
	End: "End",
	PageUp: "PageUp",
	PageDown: "PageDown",
	ArrowUp: "Up",
	ArrowDown: "Down",
	ArrowLeft: "Left",
	ArrowRight: "Right",
	Help: "Help",
	Undo: "Undo",
};

/** Characters that have a name inside `<…>`. */
const SIGNS: Readonly<Record<string, string>> = { "<": "lt", "\\": "Bslash", "|": "Bar", " ": "Space" };

/** The Cmd keys Neovim gets on a Mac; all others are the page's. */
const CMD = new Set(["s", "c", "x", "z"]);

/** `text` for `nvim_input`: only "<" would begin a key's name. */
export function typed(text: string): string {
	return text.replaceAll("<", "<lt>").replaceAll("\n", "<CR>");
}

/** What `event` is to Neovim. */
export function keyOf(event: Pressed, mac: boolean): Key {
	const { key, code, shiftKey, altKey, metaKey } = event;
	let { ctrlKey } = event;
	// An input method or a dead key has it (229 is its mark where the event says nothing else).
	if (event.isComposing || event.keyCode === 229 || key === "Dead" || key === "Process" || key === "Unidentified")
		return LEAVE;
	if (metaKey) {
		const letter = key.toLowerCase();
		if (!mac || ctrlKey || altKey || !CMD.has(letter) || (shiftKey && letter !== "z")) return LEAVE;
		return { kind: "keys", keys: `<D-${shiftKey ? "S-" : ""}${letter}>` };
	}
	// The browser's own paste off the Mac: it comes back as a paste event.
	if (!mac && ctrlKey && shiftKey && !altKey && code === "KeyV") return LEAVE;

	const name = NAMED[key] ?? (/^F([1-9]|1\d|2[0-4])$/.test(key) ? key : undefined);
	if (name !== undefined) {
		const mods = `${shiftKey ? "S-" : ""}${ctrlKey ? "C-" : ""}${altKey ? "M-" : ""}`;
		return { kind: "keys", keys: `<${mods}${name}>` };
	}
	// Shift alone, a media key and the like: names of more than one character.
	if ([...key].length !== 1) return LEAVE;

	// AltGr types a sign; Windows reports it as Ctrl and Alt together.
	let alt = altKey && !mac;
	if (event.getModifierState?.("AltGraph")) {
		alt = false;
		ctrlKey = false;
	}
	if (!ctrlKey && !alt) {
		// Option and the space bar make a space that looks like one and breaks code: nobody means it here.
		return { kind: "text", text: key === "\u00a0" ? " " : key };
	}

	let base = key;
	// With Ctrl a letter's case says nothing; Shift is named instead. A keyboard of another alphabet, and Option on a
	// Mac, hide the letter: its place on the keyboard tells it.
	const placed = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? /^Digit(\d)$/.exec(code)?.[1];
	if (placed !== undefined && (base.charCodeAt(0) > 0x7e || (mac && altKey))) base = placed;
	const letter = /^[a-z]$/i.test(base);
	let shift = "";
	if (ctrlKey && letter) {
		base = base.toLowerCase();
		if (shiftKey) shift = "S-";
	} else if (base === " " && shiftKey) shift = "S-";
	return {
		kind: "keys",
		keys: `<${shift}${ctrlKey ? "C-" : ""}${altKey && !(mac && !ctrlKey) ? "M-" : ""}${SIGNS[base] ?? base}>`,
	};
}

/** A key's notation with Ctrl added, for the phone's held Ctrl; undefined for text of more than one key. */
export function withCtrl(keys: string): string | undefined {
	const named = /^<([^<>]+)>$/.exec(keys)?.[1];
	if (named !== undefined) return `<C-${named}>`;
	if ([...keys].length !== 1) return undefined;
	return `<C-${SIGNS[keys] ?? keys.toLowerCase()}>`;
}

export interface FieldHost {
	readonly touch: boolean;
	readonly mac: boolean;
	readonly label: string;
	/** Ends what listens outside the field. */
	readonly signal: AbortSignal;
	takesKey(event: KeyboardEvent): boolean;
	/** Sends `nvim_input` notation. */
	input(keys: string): void;
	/** Sends characters a person typed. `pressed`: just now, with a key that isn't held down since. */
	text(text: string, pressed: boolean): void;
	paste(text: string): void;
	focused(focused: boolean): void;
	/** What an input method has so far (`""`: nothing), and how much of it stands before its cursor. */
	composing(text: string, caret: number): void;
}

/** Longer than this the field starts over: it is only the on-screen keyboard's memory of the word. */
const FIELD_MAX = 200;

/** Latin text an on-screen keyboard still holds as "composed" is typed text; other alphabets are chosen first. */
const LATIN = /^[\u0020-\u024f\u2010-\u203a]*$/;

export class Field {
	readonly element: HTMLTextAreaElement;
	readonly #host: FieldHost;
	/** What the empty field holds: on a phone a space, as a Backspace in an empty field is told to nobody. */
	readonly #rest: string;
	/** The field's text as far as Neovim has it. */
	#sent = "";
	#composing = false;
	/** What is being composed, where it is not sent as it is written. */
	#pending = "";
	/** A dead key was pressed: this keyboard needs the field in every mode. */
	#dead = false;

	constructor(host: FieldHost) {
		this.#host = host;
		this.#rest = host.touch ? " " : "";
		const field = document.createElement("textarea");
		this.element = field;
		for (const [name, value] of Object.entries({
			"aria-label": host.label,
			autocapitalize: "off",
			autocomplete: "off",
			autocorrect: "off",
			spellcheck: "false",
			enterkeyhint: "enter",
			"data-gramm": "false",
			wrap: "off",
			rows: "1",
		}))
			field.setAttribute(name, value);
		// See-through, not transparent: a phone doesn't bring a field of no opacity into view. 16 px: a smaller one makes
		// iOS zoom in.
		field.style.cssText =
			"position:absolute;left:0;top:0;width:1px;height:20px;margin:0;padding:0;border:0;outline:0;resize:none;overflow:hidden;" +
			"background:transparent;color:transparent;caret-color:transparent;font-size:16px;line-height:20px;white-space:pre;" +
			"box-shadow:none;border-radius:0;appearance:none;pointer-events:none;min-width:0;min-height:0;z-index:0";
		field.value = this.#rest;
		this.#sent = this.#rest;
		field.addEventListener("keydown", (event) => this.#keydown(event));
		field.addEventListener("beforeinput", (event) => this.#beforeInput(event));
		field.addEventListener("input", () => {
			this.#changed();
			this.#caretMoved();
		});
		field.addEventListener("compositionstart", () => {
			this.#composing = true;
			// The browser marks the text in the field as well: a coloured strip, as narrow as the field.
			if (!host.touch) field.style.clipPath = "inset(100%)";
		});
		field.addEventListener("compositionupdate", (event) => {
			this.#pending = this.#live(event.data) ? "" : event.data;
			// The field has the new text and its cursor only after this event.
			host.composing(this.#pending, this.#pending.length);
		});
		// The arrows move within the composed text without changing it. Some browsers tell the field, some the page.
		for (const at of [field, document])
			at.addEventListener("selectionchange", () => this.#caretMoved(), { signal: host.signal });
		field.addEventListener("compositionend", () => {
			this.#composing = false;
			this.#pending = "";
			field.style.clipPath = "";
			host.composing("", 0);
			this.#changed();
		});
		field.addEventListener("paste", (event) => {
			event.preventDefault();
			this.reset();
			host.paste(event.clipboardData?.getData("text/plain") ?? "");
		});
		// The page's or the app's own menu, where no key was pressed.
		field.addEventListener("copy", (event) => {
			event.preventDefault();
			host.input("<D-c>");
		});
		field.addEventListener("cut", (event) => {
			event.preventDefault();
			host.input("<D-x>");
		});
		field.addEventListener("focus", () => {
			this.reset();
			host.focused(true);
		});
		field.addEventListener("blur", () => {
			this.#composing = false;
			this.#pending = "";
			field.style.clipPath = "";
			host.composing("", 0);
			host.focused(false);
		});
	}

	/** The composed text ends the field, so its cursor is told by what the field has before it. */
	#caretMoved(): void {
		const { value, selectionEnd } = this.element;
		const text = this.#pending;
		if (!this.#composing || text === "" || !value.endsWith(text)) return;
		this.#host.composing(text, Math.max(0, selectionEnd - (value.length - text.length)));
	}

	/** Starts over: Neovim's cursor moved in another way than by typing here. */
	reset(): void {
		if (this.#composing && this.#rest === "") return;
		this.#sent = this.#rest;
		if (this.element.value !== this.#rest) this.element.value = this.#rest;
		this.element.setSelectionRange(this.#rest.length, this.#rest.length);
	}

	/**
	 * In a mode of commands a Mac's field takes no text: macOS then neither offers accents for a held key nor hands it to
	 * an input method, and every key arrives as it is. Never on a phone, which would close its keyboard.
	 */
	commands(on: boolean): void {
		const readOnly = on && this.#host.mac && !this.#host.touch && !this.#dead;
		if (this.element.readOnly !== readOnly && !this.#composing) this.element.readOnly = readOnly;
	}

	#keydown(event: KeyboardEvent): void {
		const { touch, mac } = this.#host;
		if (this.#host.takesKey(event)) return;
		if (event.key === "Dead" && this.element.readOnly) {
			this.#dead = true;
			this.element.readOnly = false;
		}
		const key = keyOf(event, mac);
		if (key.kind === "leave" || this.#composing || (key.kind === "text" && touch)) return;
		event.preventDefault();
		if (key.kind === "text") this.#host.text(key.text, event.isTrusted && !event.repeat);
		else this.#host.input(key.keys);
		this.reset();
	}

	/** Enter from a keyboard that told no key; undo would bring back what the field held long ago. */
	#beforeInput(event: InputEvent): void {
		if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
			event.preventDefault();
			this.#host.input("<CR>");
			this.reset();
		} else if (event.inputType.startsWith("history")) event.preventDefault();
	}

	/** Whether composed text goes out as it is written: a phone's keyboard holds every word that way. */
	#live(text: string): boolean {
		return this.#host.touch && LATIN.test(text);
	}

	/** Sends what is different in the field: a correction is a few Backspaces and the new letters. */
	#changed(): void {
		const { value } = this.element;
		if (this.#composing && !this.#live(value)) return;
		const before = [...this.#sent];
		const now = [...value];
		let same = 0;
		while (same < before.length && before[same] === now[same]) same++;
		let added = now.slice(same).join("");
		// A phone turns quotes around by itself; code wants the plain ones.
		if (this.#host.touch) added = added.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
		this.#sent = value;
		if (before.length > same) this.#host.input("<BS>".repeat(before.length - same));
		if (added !== "") this.#host.text(added, false);
		if (this.#composing) return;
		if (!this.#host.touch || value.length > FIELD_MAX || !value.startsWith(this.#rest)) this.reset();
	}
}
