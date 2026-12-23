// Where the button stands: right above its composer, at its end. In a coding session that is the row over the
// transcript's lower edge, which holds the subagents' summary and Share: the button goes in last, so the row lays them
// out together and keeps its room. Any other composer has no such row: a subagent's has only its transcript above, over
// whose edge the button stands and takes no room; a new session's has its own choices right above, so there it takes a
// line of its own.
//
// The page has no slot there, so it goes by the page's marks (`data-composer`, `data-main-foot`, `data-coding-here`,
// `data-subagents-bar`) and never moves or changes an element of the page.

import { type RefObject, useLayoutEffect, useState } from "react";
import { OWN } from "./page-copy.ts";
import styles from "./screenshot.module.css";

/** What the row above a coding session's composer holds. */
const ROW = "[data-coding-here], [data-subagents-bar]";

/** An element of the plugin's own above the composer `mark` is a part of; `undefined` until it is found. */
export function usePlaceAbove(mark: RefObject<HTMLElement | null>): HTMLElement | undefined {
	const [place, setPlace] = useState<HTMLElement>();
	useLayoutEffect(() => {
		const below = mark.current?.closest("[data-composer-below]");
		const composer = below?.parentElement?.querySelector<HTMLElement>(":scope > [data-composer]");
		const parent = composer?.parentElement;
		if (composer === undefined || composer === null || parent === undefined || parent === null) return;
		const element = document.createElement("div");
		element.setAttribute(OWN, "");
		const put = () => {
			const row = rowOf(composer, parent);
			if (row === undefined) {
				if (element.nextElementSibling === composer) return;
				composer.before(element);
				const over = parent.matches("[data-main-foot]");
				element.className = (over ? styles.corner : styles.line) ?? "";
				// No room at all over the transcript: not the gap its parent leaves between its children either.
				const gap = over ? Number.parseFloat(getComputedStyle(parent).rowGap) || 0 : 0;
				element.style.marginBlockEnd = gap === 0 ? "" : `-${gap}px`;
				return;
			}
			if (element.parentElement !== row) {
				element.className = styles.row ?? "";
				element.style.marginBlockEnd = "";
				row.append(element);
			}
		};
		put();
		// The row's own parts come and go: Share once it is known who is here, the summary with the first subagent.
		const watch = new MutationObserver(put);
		watch.observe(parent, { childList: true });
		for (const child of parent.children)
			if (child !== composer) watch.observe(child, { childList: true, subtree: true });
		setPlace(element);
		return () => {
			watch.disconnect();
			element.remove();
			setPlace(undefined);
		};
	}, [mark]);
	return place;
}

/** The row above `composer` in the conversation's dock, while it shows something. */
function rowOf(composer: HTMLElement, parent: HTMLElement): Element | undefined {
	if (!parent.matches("[data-main-foot]")) return undefined;
	for (const child of parent.children)
		if (child !== composer && !child.hasAttribute(OWN) && child.querySelector(ROW) !== null) return child;
	return undefined;
}
