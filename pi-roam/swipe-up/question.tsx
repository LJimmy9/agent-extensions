// Whether a session shall go for good, asked at one place whatever row it was asked from: over the sheet's foot, Delete
// on the left. The buttons of the rows stand on the right, so where a finger pressed one, no second tap finds Delete.

import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { hasDraft, keepGone, type Remove } from "./leave.ts";
import { type Answer, noticingLoss } from "./loss.ts";
import { messages } from "./messages.ts";
import styles from "./picker.module.css";
import type { Server, SessionItem } from "./sessions.ts";

/**
 * `place`: the session's, whose Move deletes it; `server`: whether Pi is there now; `failed`: why the last try didn't
 * delete it; `onEnd`: it is over, deleted or not. `onLeave`, given for the session open now: Delete leaves it to that.
 */
export function Question({
	item,
	place,
	server,
	failed,
	onEnd,
	onLeave,
}: {
	readonly item: SessionItem;
	readonly place: WorkspaceId;
	readonly server: Server;
	readonly failed: string | undefined;
	readonly onEnd: () => void;
	readonly onLeave: ((remove: Remove) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const above = useWorkspace(place, NO_READ);
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	const action = useAction();
	const [refused, setRefused] = useState(failed);
	const title = useId();
	const text = useId();
	const cancel = useRef<HTMLButtonElement>(null);
	// As the question comes up: it asks about what stands there then.
	const [draft] = useState(() => hasDraft(item.id));
	useLayoutEffect(() => cancel.current?.focus({ preventScroll: true }), []);
	const remove = async () => {
		// Without a connection Pi keeps a call and sends it once there is one again, however long after: never this one.
		// The open one is left first, so only while Pi surely answers.
		const reached = onLeave === undefined ? server.connected : server.current;
		if (!reached || move === undefined) return setRefused(t(reached ? "deleteNotNow" : "deleteOffline"));
		if (onLeave !== undefined) return onLeave((session, ctx) => move.removeWorkspace({ workspace: session }, ctx));
		setRefused(undefined);
		const answer: Answer = { lost: false };
		const result = await action.run((ctx) => noticingLoss(move.removeWorkspace({ workspace: item.id }, ctx), answer));
		// Deleted after all, the session leaves the list, and its question goes with it.
		if (answer.lost) setRefused(t("deleteLost"));
		if (result.kind !== "done") return;
		keepGone(item.id, place);
		onEnd();
	};
	/** A no; none while Delete is under way, which nothing can take back. */
	const no = () => {
		if (!action.pending) onEnd();
	};
	const error = refused ?? action.error;
	return (
		<div className={styles.asking}>
			{/* A tap beside the question is a no, and nothing else. */}
			<div aria-hidden className={styles.beside} data-jl-picker-beside="" onClick={no} />
			<div
				aria-describedby={text}
				aria-labelledby={title}
				className={styles.question}
				data-jl-picker-confirm={item.id}
				onKeyDown={(event) => {
					if (event.key !== "Escape") return;
					// The question's, not the sheet's, which would close.
					event.stopPropagation();
					no();
				}}
				role="alertdialog"
			>
				<h3 className={styles.questionTitle} id={title}>
					{t("deleteTitle", item.name)}
				</h3>
				<p className={styles.questionText} id={text}>
					{[
						onLeave === undefined ? undefined : t("deleteOpen"),
						item.working ? t("deleteWorking") : undefined,
						draft ? t("deleteDraft") : undefined,
						t("deleteText"),
					]
						.filter(Boolean)
						.join(" ")}
				</p>
				{error === undefined ? null : <ErrorLine text={error} />}
				<div className={styles.answers}>
					<Button
						className={styles.barButton}
						data-jl-picker-confirm-delete=""
						onClick={() => void remove()}
						pending={action.pending}
						semantic="negative"
					>
						{t("deleteAct")}
					</Button>
					<Button
						className={styles.barButton}
						data-jl-picker-confirm-cancel=""
						disabled={action.pending}
						hierarchy="secondary"
						onClick={no}
						ref={cancel}
					>
						{t("cancel")}
					</Button>
				</div>
			</div>
		</div>
	);
}

const NO_READ = [] as const;
