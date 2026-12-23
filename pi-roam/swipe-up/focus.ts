// The focus around a sheet that a swipe opens. Browsers ring a focus that no tap came before, and a swipe is none: so
// each control that gets the focus on the way into the sheet and back goes without its ring, as after a tap on a button.

/** On the element whose focus ring is left out (`swipe-up.module.css`). */
const QUIET = "data-jl-swipe-up-quiet";

/** Where a script's focus brings up the keyboard. */
const FIELD = "input, textarea, [contenteditable]";

/**
 * Leaves the ring off each element that gets the focus from now on (not a text field, which shows its focus however it
 * came), until the focus leaves it or a key is pressed. A tap or a swipe once `open` says the sheet is closed ends it:
 * the focus is the page's own again.
 */
export function quietFocus(open: () => boolean): void {
	let quiet: Element | undefined;
	const loud = () => {
		quiet?.removeAttribute(QUIET);
		quiet = undefined;
	};
	// Two lives: the focus is followed until the page is the person's again, the ring left out until its element is.
	const following = new AbortController();
	const showing = new AbortController();
	const end = () => {
		following.abort();
		if (quiet === undefined) showing.abort();
	};
	document.addEventListener(
		"focusin",
		({ target }) => {
			loud();
			if (!(target instanceof Element) || target.matches(FIELD)) return;
			quiet = target;
			quiet.setAttribute(QUIET, "");
		},
		{ capture: true, signal: following.signal },
	);
	document.addEventListener(
		"pointerdown",
		() => {
			if (!open()) end();
		},
		{ capture: true, signal: following.signal },
	);
	document.addEventListener(
		"focusout",
		({ target }) => {
			// The window lost the focus, not the element: it has it again when the person comes back.
			if (target === document.activeElement) return;
			loud();
			if (following.signal.aborted) showing.abort();
		},
		{ capture: true, signal: showing.signal },
	);
	document.addEventListener(
		"keydown",
		() => {
			loud();
			end();
		},
		{ capture: true, signal: showing.signal },
	);
}

/**
 * Where the focus goes as the sheet closes: the control that had it (`before`), unless it is gone or a text field,
 * whose focus would bring up the keyboard; else the app's menu button, which opens the sidebar.
 */
export function focusAfter(before: Element | null, button: HTMLElement | undefined): HTMLElement | null {
	const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : undefined;
	if (back !== undefined && !back.matches(FIELD)) return back;
	return button?.isConnected ? button : null;
}
