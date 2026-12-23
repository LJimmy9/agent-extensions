// While a field is written in, a finger moves what is in Pi, not the page Pi is in.
//
// In Radius the phone has moved the outer page up so that the message box stands on the keyboard. A finger's drag that
// nothing in Pi scrolls for, on the message box or past the conversation's end, goes to that page: it slid back down, and
// Send with it under the keyboard.

import { caretBox } from "./aim.ts";
import { takesTyping } from "./field.ts";

/** How far (px) from the caret a finger may take hold of it, to move it. */
const CARET = 28;
/** How long (ms) a finger rests before the phone takes its drag for a selection. */
const LONG_PRESS = 300;
/**
 * Movement (px) before a drag's way is read, as for Pi's own swipe. iOS tells of moves within a tap: one cancelled there
 * takes the tap with it. It scrolls after more than this.
 */
const DECIDE = 6;

/** Whether something from `target` up scrolls by a finger's drag down (`by` over 0: to what is above) or up. */
export function scrolls(target: Element | null, by: number): boolean {
	for (let box = target; box !== null; box = box.parentElement) {
		const { scrollTop, scrollHeight, clientHeight } = box;
		if (scrollHeight <= clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
		if (by > 0 ? scrollTop > 0 : scrollTop + clientHeight < scrollHeight - 1) return true;
	}
	return false;
}

/**
 * Keeps the page Pi is in where it is until `signal` ends. In the field in use a finger on the caret moves it, one that
 * rests first selects, and one on a selection may move its ends: these drags are the phone's.
 */
export function holdPage(signal: AbortSignal): void {
	/** The drag going on, and whether the page is held for it once its way is known. */
	let drag: { readonly x: number; readonly y: number; readonly at: number; held?: boolean } | undefined;
	addEventListener(
		"touchstart",
		({ touches, timeStamp }) => {
			const [touch] = touches;
			drag = touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY, at: timeStamp } : undefined;
		},
		{ capture: true, passive: true, signal },
	);
	addEventListener(
		"touchmove",
		(event) => {
			const [touch] = event.touches;
			if (drag === undefined || touch === undefined || event.touches.length > 1) return;
			if (drag.held === undefined) {
				const across = touch.clientX - drag.x;
				const by = touch.clientY - drag.y;
				if (Math.hypot(across, by) < DECIDE || Math.abs(by) <= Math.abs(across)) return;
				const target = event.target as Element;
				const field = document.activeElement;
				const writes = takesTyping(field) && field.contains(target);
				const caret = writes ? caretBox(field) : undefined;
				const moves =
					(writes && (event.timeStamp - drag.at > LONG_PRESS || document.getSelection()?.isCollapsed === false)) ||
					(caret !== undefined &&
						drag.y > caret.top - CARET &&
						drag.y < caret.bottom + CARET &&
						Math.abs(drag.x - caret.left) < CARET);
				drag.held = !moves && !scrolls(target, by);
			}
			if (drag.held && event.cancelable) event.preventDefault();
		},
		// Last of all: a gesture of Pi or a plugin gives way to a drag that was held before it. Only a listener that is not
		// passive may hold the page.
		{ passive: false, signal },
	);
}
