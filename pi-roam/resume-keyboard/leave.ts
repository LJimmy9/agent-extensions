// Leaving the page and coming back to it, on a device worked by touch alone.
//
// A field that keeps the focus while the page is away gets its keyboard back from the phone at the return. iOS does so
// without moving the page to show the field, as it does for a tap, so the keyboard covers the message box. So the field
// is let go as the page is left. For a while after a return or a load, a field focused before any press or key is let
// go too: a script focused it, nobody asked for a keyboard.
//
// The hidden page's `blur()` reaches iOS before the page is suspended, as far as WebKit's source tells. In case it does
// not, the return lets go of the field once more.

import { caretOf, raisesKeyboard, unselect } from "./field.ts";

/** A device with touch and nothing finer: no mouse, trackpad or stylus, whose user would have a keyboard as well. */
const TOUCH_ONLY = "(pointer: coarse) and (not (any-pointer: fine))";

/**
 * How long (ms) an unasked focus is dropped: after a return, while Pi connects again, and after a load, which takes
 * longer on a slow line. Not for good: a screen reader may focus a field with no press before it.
 */
const RETURN_MS = 4000;
const LOAD_MS = 15_000;

/** What a person does before a field may take the focus. A press comes before the focus it gives. */
const ACTS = ["pointerdown", "mousedown", "touchstart", "keydown"] as const;

/**
 * Keeps the keyboard closed on returns and loads, from now until `stop`. `active` says whether the device's keyboard is
 * the one on the screen.
 */
export function closeKeyboardOnReturn(): { readonly active: () => boolean; readonly stop: () => void } {
	const life = new AbortController();
	const { signal } = life;
	const touchOnly = matchMedia(TOUCH_ONLY);
	/** The field let go of last, and how to put its caret back. */
	let left: { readonly field: HTMLElement; readonly restoreCaret: () => void } | undefined;
	/** `left`, focused again by the press going on. */
	let pressed: typeof left;
	/** What the press going on came down on. */
	let down: EventTarget | null = null;
	/** Whether a key only a real keyboard has was used since the last touch. */
	let realKeyboard = false;
	let guard: ReturnType<typeof setTimeout> | undefined;

	const active = () => touchOnly.matches && !realKeyboard;
	const letsGo = (field: EventTarget | null): field is HTMLElement =>
		active() && raisesKeyboard(field as Element | null) && field === document.activeElement;
	const letGo = () => {
		const field = document.activeElement;
		if (!letsGo(field)) return;
		left = { field, restoreCaret: caretOf(field) };
		field.blur();
		unselect(field);
	};
	const unguard = () => {
		clearTimeout(guard);
		guard = undefined;
	};
	const comeBack = (unasked: number) => {
		letGo();
		// The document fits the window and never scrolls. iOS scrolls it for a keyboard, and can leave it so.
		if ((scrollX !== 0 || scrollY !== 0) && touchOnly.matches && !raisesKeyboard(document.activeElement))
			scrollTo({ left: 0, top: 0, behavior: "instant" });
		unguard();
		guard = setTimeout(unguard, unasked);
	};

	document.addEventListener(
		"visibilitychange",
		() => (document.visibilityState === "hidden" ? letGo() : comeBack(RETURN_MS)),
		{ signal },
	);
	// A page put away whole (another address, the back-forward cache) and shown again.
	addEventListener("pagehide", letGo, { signal });
	addEventListener("pageshow", (event) => event.persisted && comeBack(RETURN_MS), { signal });

	for (const type of ACTS)
		document.addEventListener(
			type,
			(event) => {
				if (event.isTrusted) unguard();
			},
			{ capture: true, passive: true, signal },
		);
	document.addEventListener(
		"focusin",
		({ target }) => {
			if (guard !== undefined && letsGo(target)) target.blur();
			else if (left !== undefined && target === left.field) {
				pressed = left;
				left = undefined;
			}
		},
		{ capture: true, signal },
	);
	// The first tap into the field goes on where the person was writing; the next one moves the caret as ever. The tap's
	// click comes after the browser placed the caret. A long press has none, and keeps the caret it placed. Where the
	// message box became lower under the finger (`keyboard.ts`), the click is not the field's any more.
	document.addEventListener(
		"click",
		({ target }) => {
			if (
				pressed !== undefined &&
				pressed.field === document.activeElement &&
				(pressed.field.contains(target as Node) || pressed.field.contains(down as Node))
			)
				pressed.restoreCaret();
			pressed = undefined;
		},
		{ signal },
	);
	document.addEventListener(
		"pointerdown",
		(event) => {
			pressed = undefined;
			down = event.target;
			if (event.pointerType === "touch") realKeyboard = false;
		},
		{ capture: true, passive: true, signal },
	);
	document.addEventListener(
		"keydown",
		(event) => {
			// On-screen keyboards send none of these; arrows some do.
			if (event.ctrlKey || event.metaKey || event.altKey || event.key === "Escape") realKeyboard = true;
		},
		{ capture: true, passive: true, signal },
	);

	// A page just loaded, untouched. An apply of the plugins starts this anew under a person's hands: they acted already.
	if (navigator.userActivation?.hasBeenActive === false) comeBack(LOAD_MS);

	return {
		active,
		stop: () => {
			life.abort();
			unguard();
		},
	};
}
