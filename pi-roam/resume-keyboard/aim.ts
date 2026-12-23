// The box of the message's text as the phone sees it while it makes room for the keyboard.
//
// In Radius the phone moves the outer page by the box of the field that takes the focus: it puts the box's middle in
// the middle of the room above the keyboard, and never goes past the page's lower edge (WebKit's
// `-[WKWebView _zoomToFocusRect:…]`, Chromium's `ComputeScaleAndScrollForEditableElementRects`; read December 2026). It
// takes the box whole, not cut off by what the text scrolls in. So a long draft tapped again put a line of its middle
// there and left Send under the keyboard, and on a phone on its side a short one did.
//
// So for that moment the field is as tall as what shows of it, and reaches down to the page's lower edge, behind the
// buttons: then the lower edge comes to stand on the keyboard, whatever the keyboard's height. Nothing of it is seen.

/** How long (ms) the phone may take to look at the field: Android does so once its keyboard is up. */
const AIM_MS = 800;
/** What ends it sooner: the person goes on. */
const GOES_ON = ["touchstart", "pointerdown", "keydown", "beforeinput", "blur"] as const;

/** The composers the phone's keyboard is raised for at the page's lower edge: Pi's message box, or another plugin's. */
const DOCKED = "[data-composer-field], [data-quote-selection]";

/** The box `field`'s text scrolls in: the field itself, or the nearest around it. */
export function scrollerOf(field: HTMLElement): HTMLElement | undefined {
	for (let box: HTMLElement | null = field; box !== null && box !== document.body; box = box.parentElement)
		if (getComputedStyle(box).overflowY !== "visible") return box;
	return undefined;
}

/** What shows of `field`: from its top to its lower edge (px from the page's top), cut off by what it scrolls in. */
export function shown(field: HTMLElement): { readonly top: number; readonly bottom: number } {
	const { top, bottom } = field.getBoundingClientRect();
	const around = scrollerOf(field)?.getBoundingClientRect();
	return around === undefined
		? { top, bottom }
		: { top: Math.max(top, around.top), bottom: Math.min(bottom, around.bottom) };
}

/** Whether `field` is a message's text at the page's lower edge. */
export function isDocked(field: HTMLElement): boolean {
	return field.isContentEditable && field.closest(DOCKED) !== null;
}

/**
 * Makes `field`, a docked one that takes the focus now, reach from the top of what shows of it to `foot` (px from the
 * page's top), the page's lower edge or that of Send, until the phone has looked or the person goes on; then `done` is
 * called. The returned function ends it at once; none where the field reaches that far already.
 */
export function aim(field: HTMLElement, foot: number, done: () => void): (() => void) | undefined {
	const scroller = scrollerOf(field);
	const { top, bottom } = shown(field);
	const below = Math.round(foot - bottom);
	const around = scroller === field ? undefined : scroller;
	const scrolled = scroller?.scrollTop ?? 0;
	const { style } = field;
	const padding = Number.parseFloat(getComputedStyle(field).paddingBottom) || 0;
	const life = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const end = () => {
		if (life.signal.aborted) return;
		life.abort();
		clearTimeout(timer);
		const now = field.scrollTop;
		for (const name of [
			"box-sizing",
			"height",
			"max-height",
			"overflow",
			"padding-bottom",
			"margin-bottom",
			"clip-path",
		])
			style.removeProperty(name);
		(around ?? field).scrollTop = now;
	};
	if (below <= 0 || bottom <= top) return undefined;
	style.boxSizing = "border-box";
	style.maxHeight = "none";
	style.height = `${bottom - top + below}px`;
	style.overflow = "hidden";
	// The text scrolls as far as before, and what stands around the field stays where it is.
	style.paddingBottom = `${padding + below}px`;
	style.marginBottom = `${-below}px`;
	// The buttons lie under it now: neither its text nor a press on it is to be there.
	style.clipPath = `inset(0 0 ${below}px 0)`;
	field.scrollTop = scrolled;
	if (around !== undefined) around.scrollTop = 0;
	const finish = () => {
		if (life.signal.aborted) return;
		end();
		done();
	};
	timer = setTimeout(finish, AIM_MS);
	for (const type of GOES_ON)
		document.addEventListener(type, finish, { capture: true, passive: true, signal: life.signal });
	return end;
}

/**
 * Scrolls `field`'s text so its caret shows, in the field itself or in the box around it: Pi's message box looks after
 * the boxes around its text only, and only as it writes. The caret's lower end (px from the page's top); none where it
 * can't be told, as in a plain input, or with text selected.
 */
export function showCaret(field: HTMLElement): number | undefined {
	const caret = caretBox(field);
	if (caret === undefined) return undefined;
	const { top, bottom } = shown(field);
	const by = caret.bottom > bottom ? caret.bottom - bottom : caret.top < top ? caret.top - top : 0;
	const scroller = scrollerOf(field);
	if (by !== 0 && scroller !== undefined) scroller.scrollTop += by;
	return Math.min(caret.bottom - by, bottom);
}

/**
 * The box of the caret in `field`, an editor; on an empty line, the line's break. None while text is selected: on iOS the
 * selection's focus is always its lower end, whichever end the finger moves.
 */
export function caretBox(field: HTMLElement): DOMRect | undefined {
	const selection = field.isContentEditable ? document.getSelection() : null;
	const node = selection?.focusNode ?? null;
	if (selection?.isCollapsed !== true || node === null || !field.contains(node)) return undefined;
	const { focusOffset: at } = selection;
	const range = document.createRange();
	range.setStart(node, at);
	const end = node instanceof Text ? node.length : node.childNodes.length;
	const boxes = [
		() => {},
		() => range.setEnd(node, Math.min(end, at + 1)),
		() => range.setStart(node, Math.max(0, at - 1)),
	];
	for (const widen of boxes) {
		widen();
		const box = range.getBoundingClientRect();
		if (box.height > 0) return box;
	}
	return undefined;
}
