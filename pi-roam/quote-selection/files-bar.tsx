// The bar while files are picked in a Changes pane: how many, Quote, Commit, Clear. For a mouse it floats over the
// pane's bottom. Worked by touch, on a phone say, it is the last part of the pane's side the files are picked in: the
// side's list ends above it, so its last rows scroll clear, and it goes with the side, to the back with its tab, under
// the sidebar and sheets.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type MouseEvent, type ReactPortal, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { fromCheck } from "./file-picks.ts";
import finger from "./files-bar.module.css";
import { messages } from "./messages.ts";
import { FormatQuoteIcon } from "./quote-icon.tsx";
import { ignoreSecondTap, spotOf } from "./second-tap.ts";
import mouse from "./selection-quote.module.css";

/** How far over the Changes pane's bottom edge the bar stands, for a mouse. */
const BAR_GAP = 14;

/** How far (px) the bar slides up as it comes (`files-bar.module.css`). */
const RISE = 8;
/**
 * How long (ms) the second of a double tap is waited for: after a press on the bar, as what it opens may be worked soon;
 * and after the bar came, for a tap as `NEAR` (px) the check that brought it.
 */
const SECOND_MS = 500;
const NEAR = 24;

export function FilesBar(props: {
	readonly pane: Element;
	readonly count: number;
	/** Told where its button stands. */
	readonly onQuote: (box: DOMRect) => void;
	/** None where the pane can't commit: Pi's own, the folder's files, or one showing commits. */
	readonly onCommit: (() => void) | undefined;
	readonly onClear: () => void;
}): ReactPortal {
	const { t } = useMessages(messages);
	const { pane, count, onQuote, onCommit, onClear } = props;
	// The changes plugin's side can hold it; Pi's own pane can't.
	const docked = pane.hasAttribute("data-changes-view") && matchMedia("(pointer: coarse)").matches;
	const styles = docked ? finger : mouse;
	const bar = useRef<HTMLDivElement>(null);
	const came = useRef(Number.NEGATIVE_INFINITY);
	useLayoutEffect(() => {
		if (!docked || bar.current === null) return;
		came.current = performance.now();
		// The bar takes the foot of what was in sight: a row just picked there scrolls clear of it.
		const { top, bottom } = bar.current.getBoundingClientRect();
		const last = Array.from(
			pane.querySelectorAll("[data-quote-files-picked]"),
			(row) => row.querySelector(":scope > header") ?? row,
		)
			.map((head) => ({ head, box: head.getBoundingClientRect() }))
			.filter(({ box }) => box.height > 0 && box.top < bottom)
			.sort((a, b) => b.box.bottom - a.box.bottom)[0]?.head;
		const list = last?.closest("[data-vcs-diffs], [data-changes-tree]");
		if (last === undefined || list == null) return;
		const over = () => {
			const foot = Math.min(list.getBoundingClientRect().bottom, top - RISE);
			return Math.ceil(last.getBoundingClientRect().bottom - foot);
		};
		if (over() > 0) list.scrollBy({ top: over(), behavior: "instant" });
		// On the phone's side the whole pane scrolls, too.
		if (over() > 0) pane.closest("[data-vcs-pane]")?.scrollBy({ top: over(), behavior: "instant" });
	}, [docked, pane]);
	const bounds = pane.getBoundingClientRect();
	const style: CSSProperties | undefined = docked
		? undefined
		: { left: bounds.left + bounds.width / 2, bottom: window.innerHeight - bounds.bottom + BAR_GAP };
	/**
	 * For a finger what a press opens comes in the bar's place: the second of a double tap must not land on that, nor
	 * one on the check that brought the bar on what came under it.
	 */
	const press = (action: () => void) => (event: MouseEvent) => {
		const soon = docked && event.detail > 0 && performance.now() - came.current < SECOND_MS;
		if (soon && fromCheck(event.clientX, event.clientY) < NEAR) return;
		const spot = docked ? spotOf(event) : undefined;
		if (spot !== undefined) ignoreSecondTap(spot, SECOND_MS);
		action();
	};
	const size = docked ? 18 : 16;
	return createPortal(
		<div
			aria-label={t("filesBar")}
			className={styles.bar}
			data-quote-selection=""
			ref={bar}
			role="toolbar"
			style={style}
		>
			<span className={styles.barCount}>{t(docked ? "picked" : "filesPicked", count)}</span>
			<button
				className={styles.barQuote}
				onClick={(event) => {
					const box = event.currentTarget.getBoundingClientRect();
					press(() => onQuote(box))(event);
				}}
				title={t("quoteFiles")}
				type="button"
			>
				<FormatQuoteIcon size={size} />
				<span>{t("quote")}</span>
			</button>
			{onCommit === undefined ? null : (
				<button className={styles.barCommit} onClick={press(onCommit)} title={t("commitFilesTitle")} type="button">
					{t("commitFiles")}
				</button>
			)}
			<button
				aria-label={t("clearFiles")}
				className={styles.barClear}
				onClick={press(onClear)}
				title={t("clearFiles")}
				type="button"
			>
				<svg
					aria-hidden="true"
					fill="none"
					height={size - 2}
					stroke="currentColor"
					viewBox="0 0 16 16"
					width={size - 2}
				>
					<path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" strokeWidth={2} />
				</svg>
			</button>
		</div>,
		docked ? pane : document.body,
	);
}
