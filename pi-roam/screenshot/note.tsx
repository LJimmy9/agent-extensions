// What the camera has to say: that a message waits for its picture, or what went wrong. A popover over the camera: it
// moves nothing on the page and takes no focus, so a phone's keyboard stays as it is while the person writes on.

import { Button } from "@earendil-works/elanor-react";
import { DownloadIcon, Popover, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { save } from "./file.ts";
import { messages } from "./messages.ts";
import { OWN } from "./page-copy.ts";
import styles from "./screenshot.module.css";
import type { Trouble } from "./shots.ts";

/**
 * `sending`: a send waits for the picture. `left`: the picture is in the message now, but the send that waited for it
 * didn't go. Else why there is no picture in the message, `nowhere` as its box takes no files (`unsent`: a send waited,
 * and didn't go either).
 */
export type Note =
	| { readonly kind: "sending" | "left" }
	| { readonly kind: Trouble | "nowhere"; readonly file: File | undefined; readonly unsent: boolean };

export function NotePopover({
	note,
	anchor,
	act,
	onClose,
}: {
	readonly note: Note;
	readonly anchor: Element;
	/** What the note's first button does: sends without the picture, sends now, or makes the picture again. */
	readonly act: () => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const { onOpenChange } = popup;
	useEffect(() => onOpenChange(true), [onOpenChange]);
	const { kind } = note;
	const trouble = "file" in note ? note : undefined;
	const action =
		kind === "sending" ? t("without") : kind === "left" ? t("send") : kind === "nowhere" ? undefined : t("again");
	return (
		<Popover.Root
			popup={{
				...popup,
				onOpenChange: (open) => {
					// A press beside it is no answer to a send that still waits.
					if (!open && kind === "sending") return;
					onOpenChange(open);
					if (!open) onClose();
				},
			}}
		>
			<Popover.Portal>
				<Popover.Positioner align="end" anchor={anchor} side="top">
					{/* No part of a picture taken again: marked as the plugin's own. */}
					<Popover.Popup
						{...{ [OWN]: "" }}
						className={styles.note}
						data-jl-screenshot-note={kind}
						finalFocus={false}
						initialFocus={false}
						onMouseDown={(event) => event.preventDefault()}
					>
						<Popover.Title className={styles.words}>
							{trouble?.unsent ? `${t(kind)} ${t("unsent")}` : t(kind)}
						</Popover.Title>
						<div className={styles.ways}>
							{action === undefined ? null : (
								<Button
									data-jl-screenshot-act=""
									hierarchy={kind === "sending" ? "secondary" : "primary"}
									onClick={act}
								>
									{action}
								</Button>
							)}
							{trouble?.file === undefined ? null : (
								<Button
									data-jl-screenshot-save=""
									hierarchy="secondary"
									iconStart={<DownloadIcon />}
									onClick={() => trouble.file && save(trouble.file)}
								>
									{t("save")}
								</Button>
							)}
							{kind === "sending" ? null : (
								<Button data-jl-screenshot-close="" hierarchy="tertiary" onClick={onClose}>
									{t("close")}
								</Button>
							)}
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
