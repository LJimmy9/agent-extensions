// Presses that were meant for what stood there a moment ago. The camera moves as the message box grows: the second of a
// double tap then lands on whatever came under the finger.

/** How far around `spot` a finger's second tap still lands, in pixels. */
const AROUND = 12;
const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;

/** From now until the function it answers is called, no press at `spot` reaches the page. */
export function hush(spot: DOMRect): () => void {
	const stop = (event: MouseEvent) => {
		// A key's click has no place: it was meant for what has the focus.
		if (event.type === "click" && event.detail === 0) return;
		const { clientX: x, clientY: y } = event;
		if (x < spot.left - AROUND || x > spot.right + AROUND || y < spot.top - AROUND || y > spot.bottom + AROUND)
			return;
		event.preventDefault();
		event.stopImmediatePropagation();
	};
	for (const press of PRESSES) window.addEventListener(press, stop, { capture: true });
	return () => {
		for (const press of PRESSES) window.removeEventListener(press, stop, { capture: true });
	};
}
