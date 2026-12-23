// Where a swipe up may start, read from the page as it is when the finger goes down: in the coding app's main area on a
// phone, on the conversation's dock (the message box, its buttons and what stands around it) or, on a screen without
// one, in the lowest `STRIP` px. Never in the bottom safe area, which is the phone's own (the home indicator).
//
// Left to the page: anything under the finger that scrolls up and down (a long draft, a list reaching the bottom) or
// handles its own drags, the field being written in, everything while the on-screen keyboard is up or the page is
// zoomed in, and a page with a menu or a sheet open.

/** The coding app's main area on a phone (`app-frame.tsx`). Sheets, menus and the sidebar draw outside it. */
const MAIN = '[data-coding-app="phone"] > main';
/** The conversation's dock (the transcript plugin's `TranscriptDock`). */
const DOCK = "[data-main-foot]";
/** The coding app's button that opens the sidebar, in Pi's own bar or the one shared with Radius. */
const MENU_BUTTON = "[data-coding-rail-open]";
/** An open menu, list or sheet. */
const OVERLAY = ':is([role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"])[data-open]';
/** Where a drag moves a caret or a thumb. */
const FIELD = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

/** The height (px) of the zone above the safe area on a screen without a message box. */
const STRIP = 96;

/**
 * The coding app's menu button where a swipe may start at `y` on `target`, or `undefined` where none may. `inset`: the bottom safe
 * area's height; `keyboardUp`: whether an on-screen keyboard takes room from the page.
 */
export function swipeButton(
	target: Element,
	y: number,
	{ inset, keyboardUp }: { readonly inset: number; readonly keyboardUp: boolean },
): HTMLElement | undefined {
	if (keyboardUp || target.closest(MAIN) === null) return undefined;
	const floor = window.innerHeight - inset;
	if (y > floor || (target.closest(DOCK) === null && y < floor - STRIP)) return undefined;
	if ((window.visualViewport?.scale ?? 1) > 1.01) return undefined;
	if (target.closest(FIELD)?.contains(document.activeElement)) return undefined;
	if (takesDrags(target) || document.querySelector(OVERLAY) !== null) return undefined;
	return document.querySelector<HTMLElement>(MENU_BUTTON) ?? undefined;
}

/** Whether `target` or an element around it scrolls up and down, or handles its own drags (`touch-action: none`). */
function takesDrags(target: Element): boolean {
	for (let element: Element | null = target; element !== null; element = element.parentElement) {
		const { overflowY, touchAction } = getComputedStyle(element);
		if (touchAction === "none") return true;
		if ((overflowY === "auto" || overflowY === "scroll") && element.scrollHeight - element.clientHeight >= 1)
			return true;
	}
	return false;
}

/** How much shorter (px) the page gets for a keyboard: more than an address bar, less than any keyboard. */
const KEYBOARD_MIN = 150;

/** Follows the visible page's height; `up()` says whether an on-screen keyboard takes room from it now. */
export function watchKeyboard(): { readonly up: () => boolean; readonly stop: () => void } {
	const viewport = window.visualViewport;
	if (!viewport) return { up: () => false, stop: () => {} };
	let width = 0;
	let tallest = 0;
	let up = false;
	const measure = () => {
		// In screen pixels: a pinch zoom shrinks the visual viewport's CSS size, not the room it takes.
		const wide = Math.round(viewport.width * viewport.scale);
		const height = viewport.height * viewport.scale;
		// A turned phone starts over.
		tallest = wide === width ? Math.max(tallest, height) : height;
		width = wide;
		up = height < tallest - KEYBOARD_MIN;
	};
	measure();
	viewport.addEventListener("resize", measure);
	return { up: () => up, stop: () => viewport.removeEventListener("resize", measure) };
}
