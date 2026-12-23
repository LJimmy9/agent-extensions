// The phone's keyboard, for the page's life: it stays closed as the page comes back or loads (`leave.ts`), and while it is
// up the page knows it and the field in use stands right above it (`keyboard.ts`). It draws nothing.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import "./keyboard.module.css";
import { followKeyboard } from "./keyboard.ts";
import { closeKeyboardOnReturn } from "./leave.ts";

export default defineFacet((_host, self) => {
	pageHold(self, KeyboardHold);
});

function KeyboardHold() {
	useEffect(() => {
		const { active, stop } = closeKeyboardOnReturn();
		const unfollow = followKeyboard(active);
		return () => {
			unfollow();
			stop();
		};
	}, []);
	return null;
}
