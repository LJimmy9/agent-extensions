// The second of a double tap. The card is gone with the first one, and what stands there then takes the second: Pi's own
// button, which is Stop while the agent works, or what its footer opens. So for a moment after a press in the card
// presses at that place reach nothing.

/** How long (ms) a second tap is waited for, and how far (px) from the button it may land. */
const WAIT_MS = 1200;
/** How much later (ms) than it was made a tap may be told of, on a busy page. */
const LATE_MS = 2000;
const AROUND = 16;
const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "contextmenu"] as const;

/**
 * Where a press was: a button's box, and how far (px) the page may come down under the finger as the keyboard goes, or up
 * as it comes.
 */
export type Spot = { readonly box: DOMRect; readonly falls: number; readonly rises?: number };

/** How long (ms) a second tap is waited for after a press that brings the card, which is there to be tapped then. */
export const OPENING_MS = 600;

/** The place of the button `event` pressed; none for a key's press, which has no second tap. */
export function spotOf(event: { readonly detail: number; readonly target: EventTarget }): Spot | undefined {
	const button = event.target instanceof Element ? event.target.closest("button, [role='menuitem']") : null;
	if (button === null || event.detail === 0) return undefined;
	// In another page's frame the phone had moved the outer page up for the keyboard.
	return { box: button.getBoundingClientRect(), falls: moves() };
}

/** The place of `button`, whose press brings the card and with it the keyboard. */
export function spotBefore(button: Element): Spot {
	return { box: button.getBoundingClientRect(), falls: 0, rises: moves() };
}

/** How far (px) the phone may move the page for its keyboard: not at all but in another page's frame. */
function moves(): number {
	return window.parent === window ? 0 : window.innerHeight / 2;
}

/** Keeps presses at `spot` from the page for `wait` ms. */
export function ignoreSecondTap({ box, falls, rises = 0 }: Spot, wait = WAIT_MS): void {
	const since = performance.now();
	const stop = (event: MouseEvent) => {
		if (event.timeStamp - since > wait) return;
		// A script's or a key's click has no place.
		if (event.type === "click" && event.detail === 0) return;
		const { clientX: x, clientY: y } = event;
		if (x < box.left - AROUND || x > box.right + AROUND) return;
		if (y < box.top - AROUND - falls || y > box.bottom + AROUND + rises) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	};
	for (const press of PRESSES) window.addEventListener(press, stop, { capture: true });
	setTimeout(() => {
		for (const press of PRESSES) window.removeEventListener(press, stop, { capture: true });
	}, wait + LATE_MS);
}
