// A session's name as a field, in its row's or the sheet's head's place: Enter or the check saves, Esc or the cross
// gives up. Losing the focus does neither: a phone takes it as the person looks into another app, half a name typed.

import { IconButton, Input } from "@earendil-works/elanor-react";
import { NAME_MAX, thingsMessages, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CheckIcon, CloseIcon, ErrorLine, useAction, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type MouseEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { type Answer, noticingLoss } from "./loss.ts";
import { messages } from "./messages.ts";
import styles from "./picker.module.css";

/** `name`: the session's name now; `connected`: to Pi, now; `onEnd`: it is over, saved or not. */
export function Rename({
	session,
	name,
	connected,
	onEnd,
}: {
	readonly session: WorkspaceId;
	readonly name: string;
	readonly connected: boolean;
	readonly onEnd: () => void;
}) {
	const { t } = useMessages(messages);
	const things = useMessages(thingsMessages);
	const hold = useWorkspace(session, NO_READ);
	const rename = hold.kind === "ready" ? hold.held.can.rename : undefined;
	const action = useAction();
	// The name the edit started with: a rename from elsewhere meanwhile doesn't change what is being written.
	const [first] = useState(name);
	const [draft, setDraft] = useState(name);
	const [refused, setRefused] = useState<string>();
	const errorId = useId();
	const field = useRef<HTMLInputElement>(null);
	const ended = useRef(false);
	// In the tap that opened it, with a plain `focus()`: a phone brings up its keyboard, and the field above it, only so.
	useLayoutEffect(() => {
		field.current?.focus();
		field.current?.select();
	}, []);
	const end = () => {
		if (ended.current) return;
		ended.current = true;
		// Gone with the focus in it, no one is told that the keyboard goes.
		field.current?.blur();
		onEnd();
	};
	const save = async () => {
		const next = draft.trim();
		if (next === "" || next === first.trim() || next === name.trim()) return end();
		// As Delete (question.tsx): without a connection nothing is sent, not later either.
		if (!connected || rename === undefined) return setRefused(t(connected ? "renameNotNow" : "renameOffline"));
		const answer: Answer = { lost: false };
		const result = await action.run((ctx) => noticingLoss(rename.setName({ name: next }, ctx), answer));
		if (result.kind === "done") return end();
		if (result.kind === "failed" && !ended.current) {
			setRefused(answer.lost ? t("renameLost") : things.t("renameFailed", result.error));
			field.current?.focus();
		}
	};
	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		const { isComposing, keyCode } = event.nativeEvent;
		// An input method's own Enter and Esc; WebKit ends the composition before its last key (229).
		if (isComposing || keyCode === 229) return;
		if (event.key !== "Enter" && event.key !== "Escape") return;
		event.preventDefault();
		// Esc is the field's, not the sheet's, which would close.
		event.stopPropagation();
		if (event.key === "Enter") void save();
		else giveUp();
	};
	/** None while saving is under way: a name that is sent can't be taken back. */
	const giveUp = () => {
		if (!action.pending) end();
	};
	return (
		<div className={styles.rename} data-jl-picker-rename={session}>
			<Input
				aria-describedby={refused === undefined ? undefined : errorId}
				aria-invalid={refused !== undefined}
				aria-label={t("renameSession", first)}
				autoComplete="off"
				className={styles.renameField}
				enterKeyHint="done"
				maxLength={NAME_MAX}
				onKeyDown={onKeyDown}
				onValueChange={(value) => {
					setDraft(value);
					setRefused(undefined);
				}}
				readOnly={action.pending}
				ref={field}
				value={draft}
			/>
			<IconButton
				aria-busy={action.pending}
				aria-label={t("renameSave")}
				className={styles.rowButton}
				data-jl-picker-rename-save=""
				density="default"
				onClick={() => void save()}
				onMouseDown={keepFocus}
			>
				<CheckIcon />
			</IconButton>
			<IconButton
				aria-label={t("cancel")}
				className={styles.rowButton}
				data-jl-picker-rename-cancel=""
				density="default"
				disabled={action.pending}
				onClick={giveUp}
				onMouseDown={keepFocus}
			>
				<CloseIcon />
			</IconButton>
			{refused === undefined ? null : (
				<div className={styles.refused} id={errorId}>
					<ErrorLine text={refused} />
				</div>
			)}
		</div>
	);
}

/** The field keeps the focus under a press: without it the keyboard goes, and the button moves away from the tap. */
function keepFocus(event: MouseEvent): void {
	event.preventDefault();
}

const NO_READ = [] as const;
