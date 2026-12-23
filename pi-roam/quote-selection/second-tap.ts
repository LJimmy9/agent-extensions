// The second of a double tap. What the first one pressed is gone, and what stands there then takes the second: a tap beside
// the message box, say, would take the keyboard away again. So for a moment after a press presses at that place reach
// nothing.

/** How long (ms) a second tap is waited for after a press on the pill. */
export const PILL_MS = 600;
/** How much later (ms) than it was made a tap may be told of, on a busy page. */
const LATE_MS = 2000;
/** How far (px) from the button it may land. */
const AROUND = 16;
const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "contextmenu"] as const;

/** Where a press was: a button's box, and how far (px) up the phone may move the page under the finger for its keyboard. */
type Spot = { readonly box: DOMRect; readonly rises: number };

/** The place of the button `event` pressed; none for a key's press, which has no second tap. */
export function spotOf(event: { readonly detail: number; readonly target: EventTarget }): Spot | undefined {
	const button = event.target instanceof Element ? event.target.closest("button") : null;
	if (button === null || event.detail === 0) return undefined;
	return spotBefore(button);
}

/** The place of `button`, whose press may bring the keyboard: only another page's frame is moved for it. */
export function spotBefore(button: Element): Spot {
	return { box: button.getBoundingClientRect(), rises: window.parent === window ? 0 : window.innerHeight / 2 };
}

/** Keeps presses at `spot` from the page for `wait` ms. */
export function ignoreSecondTap({ box, rises }: Spot, wait: number): void {
	const since = performance.now();
	const stop = (event: MouseEvent) => {
		if (event.timeStamp - since > wait) return;
		// A script's or a key's click has no place.
		if (event.type === "click" && event.detail === 0) return;
		const { clientX: x, clientY: y } = event;
		if (x < box.left - AROUND || x > box.right + AROUND) return;
		if (y < box.top - AROUND || y > box.bottom + AROUND + rises) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	};
	for (const press of PRESSES) window.addEventListener(press, stop, { capture: true });
	setTimeout(() => {
		for (const press of PRESSES) window.removeEventListener(press, stop, { capture: true });
	}, wait + LATE_MS);
}
