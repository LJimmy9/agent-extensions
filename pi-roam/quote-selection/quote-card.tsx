// The card that takes a message with a quote: what is quoted, a field, Cancel and Add to message. The same one in the
// chat, the Changes pane and other plugins' parts. By keys Enter adds, Cmd+Enter (Ctrl+Enter) sends, Option+Enter
// (Alt+Enter) queues, Escape cancels; worked by touch Return is a line.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type KeyboardEvent, type SyntheticEvent, useLayoutEffect, useRef, useState } from "react";
import { messages } from "./messages.ts";
import { FormatQuoteIcon } from "./quote-icon.tsx";
import { ignoreSecondTap, spotOf } from "./second-tap.ts";
import styles from "./selection-quote.module.css";
import { type Then, thenOf } from "./then.ts";
import { touch } from "./touch.ts";

/** The card's place over the page: its left, its width, and its top or (no room below what it quotes) its bottom. */
export type CardPlace = { readonly left: number; readonly width: number } & (
	| { readonly top: number }
	| { readonly bottom: number }
);

/** How long (ms) after a press in the card its field may take the focus: later something else gives it back. */
const TAP_MS = 1000;

export function QuoteCard(props: {
	/** Its place over the page; none among a diff's lines. */
	readonly at: CardPlace | undefined;
	/** Whether it waits out of sight, under the sidebar or a sheet. */
	readonly behind: boolean;
	readonly excerpt: string;
	/** What was written in it before, kept by the caller (`onWrite`). */
	readonly message: string;
	/** Whether a press opened it now: the field takes the focus. */
	readonly opened: boolean;
	readonly onAdd: (message: string, then: Then) => void;
	readonly onCancel: () => void;
	readonly onWrite: (message: string) => void;
}) {
	const { t } = useMessages(messages);
	const { at, behind, excerpt, opened, onAdd, onCancel, onWrite } = props;
	const [message, setMessage] = useState(props.message);
	const [finger] = useState(touch);
	const card = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const pressed = useRef(Number.NEGATIVE_INFINITY);
	const inside = at === undefined;
	useLayoutEffect(() => {
		if (!opened) return;
		pressed.current = performance.now();
		// In the tap that opened the card, so the keyboard comes. There the phone brings the field above it, which it does
		// only for a focus that may move the page.
		field.current?.focus({ preventScroll: !finger });
		if (inside) card.current?.scrollIntoView({ block: "nearest" });
	}, [opened, finger, inside]);
	// As high as its words, where the browser has no `field-sizing`.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `message` is when.
	useLayoutEffect(() => {
		const area = field.current;
		if (area === null || CSS.supports("field-sizing", "content")) return;
		area.style.height = "auto";
		area.style.height = `${area.scrollHeight}px`;
	}, [message]);
	const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.nativeEvent.isComposing) return;
		if (event.key === "Escape") {
			event.preventDefault();
			onCancel();
		} else if (event.key === "Enter" && !event.shiftKey) {
			const then = thenOf(event);
			if (then === "add" && finger) return;
			// Held back, so the field writes no line.
			event.preventDefault();
			onAdd(message, then);
		}
	};
	const style: CSSProperties | undefined = at && {
		left: at.left,
		width: at.width,
		...("top" in at ? { top: at.top } : { bottom: at.bottom }),
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: keeps the page's own handlers out of the card's events.
		<div
			aria-label={t("quoteCard")}
			className={styles.card}
			data-behind={behind ? "" : undefined}
			data-finger={finger ? "" : undefined}
			data-quote-card=""
			data-quote-selection=""
			data-side={inside ? "inside" : "top" in at ? "below" : "above"}
			onClickCapture={(event) => {
				// The second of a double tap on a button would land on what stands behind the card.
				const spot = finger ? spotOf(event) : undefined;
				if (spot !== undefined) ignoreSecondTap(spot);
			}}
			onKeyDown={stop}
			onMouseDown={stop}
			onPointerDown={(event) => {
				pressed.current = performance.now();
				event.stopPropagation();
			}}
			ref={card}
			role="dialog"
			style={style}
		>
			<div className={styles.excerpt}>
				<FormatQuoteIcon className={styles.excerptMark} size={16} />
				<p>{excerpt}</p>
			</div>
			<textarea
				aria-label={t("placeholder")}
				className={styles.field}
				onChange={(event) => {
					setMessage(event.target.value);
					onWrite(event.target.value);
				}}
				onFocus={(event) => {
					// The sidebar or a sheet gives the focus back as it goes: the keyboard would come over the card.
					if (finger && performance.now() - pressed.current > TAP_MS) event.target.blur();
				}}
				onKeyDown={keys}
				placeholder={t("placeholder")}
				ref={field}
				rows={1}
				value={message}
			/>
			<div className={styles.foot}>
				{finger ? (
					<button className={styles.cancel} onClick={onCancel} type="button">
						{t("cancel")}
					</button>
				) : (
					<span className={styles.hint}>
						<span className={styles.key}>
							<kbd>↵</kbd> {t("hintAdd")}
						</span>
						<span className={styles.key} title={t("hintSendTitle")}>
							<kbd>{MOD}↵</kbd> {t("hintSend")}
						</span>
						<span className={styles.key} title={t("hintQueueTitle")}>
							<kbd>{ALT}↵</kbd> {t("hintQueue")}
						</span>
						<span className={styles.key}>
							<kbd>esc</kbd> {t("hintCancel")}
						</span>
					</span>
				)}
				<button
					className={styles.add}
					onClick={(event) => onAdd(message, thenOf(event))}
					title={finger ? undefined : t("addToChatTitle", MOD, ALT)}
					type="button"
				>
					{t("addToChat")}
				</button>
			</div>
		</div>
	);
}

const APPLE = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");
/** The send key's modifier as this computer writes it. */
const MOD = APPLE ? "⌘" : "Ctrl+";
/** The queue key's modifier as this computer writes it. */
const ALT = APPLE ? "⌥" : "Alt+";

/**
 * The card's events stay its own: React carries a portal's events up its tree, into the composer's part entry (which
 * keeps the composer's focus on a press) and the composer's keys.
 */
function stop(event: SyntheticEvent) {
	event.stopPropagation();
}
