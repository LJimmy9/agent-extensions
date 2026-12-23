// Swipe up for sessions: on a phone, a swipe up from the message box, or from the foot of a screen without one
// (`zone.ts`), pulls up a sheet of sessions and projects laid out for the thumb (`picker.tsx`). Only where the coding
// app shows its menu button: in another app and on a desktop there is no swipe. The app's own sidebar is untouched.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { createPortal, pageHold, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { trackSwipeUp } from "./gesture.ts";
import { messages } from "./messages.ts";
import { Picker, type PickerHandle } from "./picker.tsx";
import styles from "./swipe-up.module.css";
import { swipeButton, watchKeyboard } from "./zone.ts";

export default defineFacet((_host, self) => {
	pageHold(self, SwipeUpHold);
	self.contribute(Translations, messages.translations);
});

/** The jl.resume-keyboard plugin's word that the keyboard is up, also where the page can't measure it (in Radius). */
const KEYBOARD_UP = "[data-jl-keyboard]";

/** The swipe and its sheet while the window is a phone's; nothing on a desktop. */
function SwipeUpHold() {
	return useNarrowViewport() ? <SwipeUp /> : null;
}

function SwipeUp() {
	const picker = useRef<PickerHandle>(null);
	const safe = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		const keyboard = watchKeyboard();
		const stop = trackSwipeUp<{ readonly button: HTMLElement; readonly y: number }>({
			begin: (target, touch) => {
				const inset = safe.current === null ? 0 : Number.parseFloat(getComputedStyle(safe.current).paddingBlockEnd);
				const keyboardUp = keyboard.up() || document.documentElement.matches(KEYBOARD_UP);
				const button = swipeButton(target, touch.clientY, { inset: inset || 0, keyboardUp });
				return button === undefined ? undefined : { button, y: touch.clientY };
			},
			take: ({ button, y }) => {
				if (document.getSelection()?.isCollapsed === false || picker.current === null) return false;
				picker.current.pull(y, button);
				return true;
			},
			move: (_start, y) => picker.current?.follow(y),
			end: (_start, opened) => picker.current?.release(opened),
		});
		return () => {
			stop();
			keyboard.stop();
		};
	}, []);
	return (
		<>
			{createPortal(<span className={styles.safe} hidden ref={safe} />, document.body)}
			<Picker ref={picker} />
		</>
	);
}
