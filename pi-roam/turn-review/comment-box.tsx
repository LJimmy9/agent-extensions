// A comment on one row of the card: the button at its end, and the small field under it. Adding puts the comment into
// the message box behind, which doesn't take the focus: several are collected, then sent together.

import { Button, IconButton, TextArea } from "@earendil-works/elanor-react";
import { ChatBubbleIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	createContext,
	type KeyboardEvent,
	type ReactNode,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { messages } from "./messages.ts";
import styles from "./turn-review.module.css";

/** The turn the card shows, and what adds a comment to its conversation's draft; `false`: it could not. */
export const Commenting = createContext<{
	readonly turn: string;
	readonly add: (reference: string, words: string) => boolean;
}>({ turn: "", add: () => false });

/** What was written and not added yet, and what was commented on, by turn and row, for the page's life. */
const unsent = new Map<string, string>();
const commented = new Set<string>();

/** A row's comment: `button` for the row's end, `box` for under it (nothing while closed). */
export function useComment(row: string, name: string, reference: string): { button: ReactNode; box: ReactNode } {
	const { t } = useMessages(messages);
	const { turn, add } = useContext(Commenting);
	const key = `${turn} ${row}`;
	const [words, setWords] = useState(() => unsent.get(key) ?? "");
	const [open, setOpen] = useState(words !== "");
	const [done, setDone] = useState(() => commented.has(key));
	const button = useRef<HTMLButtonElement>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const pressed = useRef(false);
	const finger = matchMedia("(pointer: coarse)").matches;
	useLayoutEffect(() => {
		if (!open || !pressed.current) return;
		pressed.current = false;
		// In the press, so a phone's keyboard comes; it brings the field above it only for a focus that may move the page.
		field.current?.focus({ preventScroll: !finger });
		// With its buttons, at the card's foot too.
		field.current?.parentElement?.scrollIntoView({ block: "nearest" });
	}, [open, finger]);
	// As high as its words, where the browser has no `field-sizing`.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `words` and `open` are when.
	useLayoutEffect(() => {
		const area = field.current;
		if (area === null || CSS.supports("field-sizing", "content")) return;
		area.style.height = "auto";
		// With its border, which `scrollHeight` leaves out.
		area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
	}, [words, open]);
	const write = (next: string) => {
		setWords(next);
		if (next.trim() === "") unsent.delete(key);
		else unsent.set(key, next);
	};
	const close = () => {
		write("");
		setOpen(false);
		button.current?.focus({ preventScroll: true });
	};
	const send = () => {
		if (words.trim() === "" || !add(reference, words)) return;
		commented.add(key);
		setDone(true);
		close();
	};
	const keys = (event: KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return;
		if (event.key === "Escape") {
			// Its own: the card stays.
			event.stopPropagation();
			close();
		} else if (event.key === "Enter" && !event.shiftKey && (!finger || event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			send();
		}
	};
	return {
		button: (
			<IconButton
				aria-expanded={open}
				aria-label={t(done ? "commentAgain" : "comment", name)}
				className={styles.comment}
				data-done={done ? "" : undefined}
				density="default"
				hierarchy={done ? "primary" : "tertiary"}
				onClick={() => {
					if (!open) {
						pressed.current = true;
						setOpen(true);
					} else if (words.trim() === "") close();
					else field.current?.focus();
				}}
				// Keeps the focus in the field, which closes without it.
				onMouseDown={(event) => event.preventDefault()}
				ref={button}
			>
				<ChatBubbleIcon />
			</IconButton>
		),
		box: open ? (
			<div className={styles.box} data-review-comment="">
				<TextArea
					aria-label={t("comment", name)}
					onBlur={(event) => {
						// Left empty it goes; not where only the window lost the focus.
						if (words.trim() === "" && document.activeElement !== event.currentTarget) setOpen(false);
					}}
					onValueChange={(next: string) => write(next)}
					onKeyDown={keys}
					placeholder={t("commentHere")}
					ref={field}
					rows={1}
					value={words}
				/>
				{/* biome-ignore lint/a11y/noStaticElementInteractions: keeps the focus in the field, as above. */}
				<div onMouseDown={(event) => event.preventDefault()}>
					<Button className={styles.quiet} density="compact" hierarchy="tertiary" onClick={close}>
						{t("cancel")}
					</Button>
					<Button className={styles.add} density="compact" disabled={words.trim() === ""} onClick={send}>
						{t("add")}
					</Button>
				</div>
			</div>
		) : null,
	};
}
