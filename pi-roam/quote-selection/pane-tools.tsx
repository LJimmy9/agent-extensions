// One button in the Changes pane's head, before its layout switch and Refresh, that folds all its files: Collapse all
// while any file's diff is open, Expand all once none is. It presses the chevron of each file's header
// (`button[aria-expanded]`), so the pane keeps its own state of what is open, and reads the same chevrons for which of
// the two it is, so it follows files opened and closed one by one.
//
// The head is the vcs plugin's, drawn by React: `PaneToolsHold` (a page hold) puts a place of its own into each head's
// tools (the parent of Refresh, `[data-vcs-refresh]`) and draws Elanor's button into it by a portal, so it looks and
// behaves as Refresh does. Unmounted, it takes its places away.
//
// Over the changes plugin's other side, the folder's files, it only collapses: opening all would read the whole folder.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { openFolders } from "./inline-tree.ts";
import { messages } from "./messages.ts";
import styles from "./pane-tools.module.css";
import { AWAY, CHANGES, COLLAPSE_ASKED, FILES_SIDE } from "./places.ts";

/** The place in a head's tools that holds the button. */
const PLACE = "data-quote-files-tools";

/** Each place's key for its portal, for its life. */
const keys = new WeakMap<Element, string>();
let made = 0;

function keyOf(place: Element): string {
	let key = keys.get(place);
	if (key === undefined) {
		made += 1;
		key = `tools-${made}`;
		keys.set(place, key);
	}
	return key;
}

/** The page hold: a place in every Changes pane's head, and the button drawn into it. */
export function PaneToolsHold() {
	const [places, setPlaces] = useState<readonly Element[]>([]);
	useEffect(() => {
		let frame = 0;
		const find = () => {
			frame = 0;
			const found: Element[] = [];
			for (const pane of document.querySelectorAll(CHANGES)) {
				const tools = pane.querySelector("[data-vcs-refresh]")?.parentElement;
				if (tools == null) continue;
				let place = tools.querySelector(`:scope > [${PLACE}]`);
				if (place === null) {
					place = document.createElement("span");
					place.setAttribute(PLACE, "");
					place.className = styles.place ?? "";
					tools.prepend(place);
				}
				found.push(place);
			}
			setPlaces((now) => (now.length === found.length && now.every((one, at) => one === found[at]) ? now : found));
		};
		const schedule = () => {
			if (frame === 0) frame = requestAnimationFrame(find);
		};
		const observer = new MutationObserver(schedule);
		observer.observe(document.body, { childList: true, subtree: true });
		schedule();
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			for (const place of document.querySelectorAll(`[${PLACE}]`)) place.remove();
		};
	}, []);
	return (
		<>
			{places.map((place) => {
				const pane = place.closest(CHANGES);
				return pane === null ? null : createPortal(<FoldToggle pane={pane} />, place, keyOf(place));
			})}
		</>
	);
}

/** The chevrons of the files a pane lists. */
const CHEVRONS = "[data-vcs-file]:not([hidden] *) > header button[aria-expanded]";

/**
 * Whether any file's diff shows in a pane (`open`), none does (`closed`), it lists no file (`empty`), or it shows a folder's
 * files with every row closed (`folded`: nothing to collapse, and no Expand all).
 */
type Folding = "open" | "closed" | "empty" | "folded";

/** Collapse all while any diff of `pane` is open, else Expand all; off while it lists no file. */
function FoldToggle({ pane }: { readonly pane: Element }) {
	const { t } = useMessages(messages);
	const subscribe = useCallback(
		(changed: () => void) => {
			const observer = new MutationObserver(changed);
			observer.observe(pane, { attributeFilter: ["aria-expanded", "hidden", AWAY], childList: true, subtree: true });
			return () => observer.disconnect();
		},
		[pane],
	);
	const folding = useSyncExternalStore(subscribe, () => foldingOf(pane));
	const collapses = folding === "open" || folding === "folded";
	const label = t(collapses ? "collapseAll" : "expandAll");
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-label={label}
						className={styles.tool}
						data-quote-files-fold={collapses ? "collapse" : "expand"}
						disabled={folding === "empty" || folding === "folded"}
						hierarchy="tertiary"
						onClick={() => fold(pane, !collapses)}
					/>
				}
			>
				<svg
					aria-hidden="true"
					fill="currentColor"
					focusable="false"
					height={20}
					viewBox="0 -960 960 960"
					width={20}
				>
					<path d={collapses ? COLLAPSE_ALL : EXPAND_ALL} />
				</svg>
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

function foldingOf(pane: Element): Folding {
	const files = pane.querySelector(FILES_SIDE);
	if (files !== null) return files.querySelector("[aria-expanded='true']") === null ? "folded" : "open";
	const chevrons = Array.from(pane.querySelectorAll(CHEVRONS));
	if (chevrons.length === 0) return "empty";
	const shows = (chevron: Element) =>
		chevron.getAttribute("aria-expanded") === "true" && chevron.closest(`[${AWAY}]`) === null;
	return chevrons.some(shows) ? "open" : "closed";
}

/** Opens (`open`; the folders too) or closes every file's diff `pane` lists that isn't so yet, by its header's chevron. */
function fold(pane: Element, open: boolean): void {
	const files = pane.querySelector(FILES_SIDE);
	if (files !== null) {
		files.querySelector("[data-changes-tree]")?.dispatchEvent(new CustomEvent(COLLAPSE_ASKED));
		return;
	}
	if (open) openFolders(pane);
	for (const chevron of pane.querySelectorAll<HTMLButtonElement>(CHEVRONS)) {
		if (chevron.disabled || (chevron.getAttribute("aria-expanded") === "true") === open) continue;
		chevron.click();
	}
}

/** Material Symbols' `expand_all` and `collapse_all` (Apache-2.0), as Elanor draws them: its icons aren't host packages. */
const EXPAND_ALL =
	"M480-96 252-324l51-51 177 177 177-177 51 51L480-96ZM303-585l-51-51 228-228 228 228-51 51-177-177-177 177Z";
const COLLAPSE_ALL =
	"m289-95-50-50 241-242 241 242-50 50-191-190L289-95Zm191-478L239-815l50-50 191 190 191-190 50 50-241 242Z";
