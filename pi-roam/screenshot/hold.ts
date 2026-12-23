// Holds the sends of one message box while a picture for it is being made, so no message leaves without the picture it
// was meant to have. A composer part can't hold a send; every way to send is a press in the page first, though, a
// plugin's own too (another plugin may press Send and its keys): a click on Send, a pick in Send's menu, or a key in the
// text. The first such press is kept from the page and pressed again later, so it sends as it would have (steering,
// queued, to the people), also where the page has drawn the box anew. More presses meanwhile are the same wish, and are
// dropped.

/** A press that sends, to be pressed again (`pressAgain`): on Send, on an item of its menu, or a key in the text. */
export type Press =
	| { readonly kind: "send" }
	| { readonly kind: "pick"; readonly item: HTMLElement }
	| { readonly kind: "key"; readonly init: KeyboardEventInit };

export type Sends = {
	/** Whether a key pressed in the text sends, by the person's own keys. */
	readonly key: (event: KeyboardEvent) => boolean;
	/** Whether to keep a send from the page now; it gets the press. */
	readonly hold: (press: Press) => boolean;
};

const SEND = "[data-composer-send]";
const PICK = "[data-composer-send-as], [data-composer-send-to]";
const TEXT = '[role="textbox"]';
const FIELD = "[data-composer-field]";

/**
 * The box's own field, its text and its Send: the first one in it. Another plugin may stand a field with the same marks
 * in the box (another plugin's card, over the hidden one). A press there is none of the box's: the plugin acts on it,
 * and presses the box's own Send if it sends.
 */
const ownField = (box: Element): Element => box.querySelector(FIELD) ?? box;

/** Asks `sends` about every send of the message box `box` until the function it answers is called. */
export function holdSends(box: Element, sends: Sends): () => void {
	const hold = (event: Event, press: Press) => {
		if (!sends.hold(press)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	};
	// Send's menu is drawn at the page's end; its trigger, around Send, says that it is open.
	const menuOpen = () => ownField(box).querySelector(`[data-popup-open]:has(${SEND})`) !== null;
	const click = (event: MouseEvent) => {
		if (!(event.target instanceof Element)) return;
		const send = event.target.closest(SEND);
		// With the menu open, the click is the end of the long press that opened it: the composer drops it itself.
		if (send !== null && ownField(box).contains(send) && !menuOpen()) hold(event, { kind: "send" });
		const item = event.target.closest<HTMLElement>(PICK);
		if (item !== null && menuOpen()) hold(event, { kind: "pick", item });
	};
	const keydown = (event: KeyboardEvent) => {
		const text = event.target instanceof Element ? event.target.closest(TEXT) : null;
		if (text === null || !ownField(box).contains(text)) return;
		// An input method's key, or one an open list at the caret takes.
		if (event.isComposing || text.hasAttribute("data-popup-open") || !sends.key(event)) return;
		const { key, code, altKey, ctrlKey, metaKey, shiftKey } = event;
		hold(event, { kind: "key", init: { key, code, altKey, ctrlKey, metaKey, shiftKey } });
	};
	window.addEventListener("click", click, { capture: true });
	window.addEventListener("keydown", keydown, { capture: true });
	return () => {
		window.removeEventListener("click", click, { capture: true });
		window.removeEventListener("keydown", keydown, { capture: true });
	};
}

/** Whether `box` can send what is written in it: one just drawn may not yet. */
export function canSend(box: Element): boolean {
	return ownField(box).querySelector(`${SEND}:not(:disabled, [aria-disabled="true"])`) !== null;
}

/** Presses `press` in `box`. */
export function pressAgain(box: Element, press: Press): void {
	if (press.kind === "send") ownField(box).querySelector<HTMLElement>(SEND)?.click();
	else if (press.kind === "pick") pickAgain(box, press.item);
	else
		ownField(box)
			.querySelector(TEXT)
			?.dispatchEvent(new KeyboardEvent("keydown", { ...press.init, bubbles: true, cancelable: true }));
}

/** How many frames Send's menu, opened again, has to show. */
const MENU_FRAMES = 30;

/** Picks `pick` in the menu of `box`'s Send, which stays open while a pick is held; closed since, it is opened again. */
function pickAgain(box: Element, pick: HTMLElement): void {
	if (pick.isConnected) {
		pick.click();
		return;
	}
	const send = ownField(box).querySelector(SEND);
	if (send === null) return;
	const { left, top, width, height } = send.getBoundingClientRect();
	const at = { clientX: left + width / 2, clientY: top + height / 2 };
	send.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 2, ...at }));
	const same = ["data-composer-send-as", "data-composer-send-to"]
		.filter((name) => pick.hasAttribute(name))
		.map((name) => `[${name}="${CSS.escape(pick.getAttribute(name) ?? "")}"]`)
		.join("");
	const look = (frames: number) =>
		requestAnimationFrame(() => {
			const shown = document.querySelector<HTMLElement>(same);
			if (shown !== null) shown.click();
			else if (frames > 0) look(frames - 1);
		});
	look(MENU_FRAMES);
}

/** What a draft holds as the composer has it: words, or a chip (a mention, a long paste, a quote, an upload). */
type Segment = string | { readonly kind: string; readonly text?: string };

/**
 * Whether sending the draft `value` sends no message a picture could go with: it is empty, or a command, which goes at
 * once, as with a picture beside it it would be another one or words. Read exactly as the commands' owners read them:
 *
 * - `/clear` (`plugins/clear`, `clearAsked`): nothing but words, in any capitals, spaces around it aside.
 * - `/compact …` (Pi's `compactAsked`, in a session only): from the first character, in small letters, then the end or
 *   a space and anything, a mention too.
 */
export function goesAlone(value: readonly unknown[], inSession: boolean): boolean {
	const segments = value as readonly Segment[];
	const words = segments.every((segment) => typeof segment === "string" || segment.kind === "paste");
	// As sent, as far as it matters: a paste is its text, a quote a paragraph of its own, any other chip no space.
	const said = segments
		.map((segment) => {
			if (typeof segment === "string") return segment;
			return segment.kind === "paste" ? segment.text : segment.kind === "quote" ? "\n>" : "@";
		})
		.join("");
	if (words && ["", "/clear"].includes(said.trim().toLowerCase())) return true;
	return inSession && /^\/compact(?:\s|$)/.test(said);
}
