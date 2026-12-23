// The camera button above a message box. A tap makes a picture of the page and puts it into that box as an attached file,
// at the cursor or at the end of what is written: the person writes on and sends it. The draft, the focus and a phone's
// keyboard stay as they are, and nothing on the page moves but what the chip itself needs. A send pressed before the
// picture is there waits for it (`hold.ts`). The picture being made is the conversation's, not this camera's (`shots.ts`).

import { Composer, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { reportError } from "@earendil-works/pi-roam/v1";
import { CheckIcon, type Command, useKeyMatch, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { capture, tookTooLong, warm } from "./capture.ts";
import { pictureFile } from "./file.ts";
import { canSend, goesAlone, holdSends, type Press, pressAgain } from "./hold.ts";
import { hush } from "./hush.ts";
import { boxOf, takesFiles } from "./message-box.ts";
import { messages } from "./messages.ts";
import { type Note, NotePopover } from "./note.tsx";
import { usePlaceAbove } from "./place.ts";
import styles from "./screenshot.module.css";
import { endShot, holdPress, type Outcome, shoot, shotOf, show, watchShots } from "./shots.ts";

/**
 * How long the button ticks once the picture is made, in milliseconds. A tap in that time is an accident, the second of
 * a double tap: another picture takes another tap after it.
 */
const TICK = 1000;
/** How long a send waits before the button says so, in milliseconds: most pictures are there sooner. */
const UNSAID = 300;
/** How long a box the page has just drawn has until it can send, in milliseconds. */
const SENDABLE = 3000;

/** The composer's keys that send, by the names the transcript plugin gives them: the person may have changed them. */
const sending = (short: string): Command<unknown> => ({
	id: `pi.transcript.${short}`,
	title: messages.message("send"),
});
const SEND = sending("send");
const QUEUE = sending("queue");
const SEND_OTHER = sending("send-other");

type State = "ready" | "working" | "done";

/** The composer's part (see `web.tsx`): draws nothing in its slot, the button above the field. */
export function ScreenshotButton({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const mark = useRef<HTMLSpanElement>(null);
	const place = usePlaceAbove(mark);
	const { attach, getValue } = Composer.useActions();
	const isSend = useKeyMatch(SEND);
	const isQueue = useKeyMatch(QUEUE);
	const isSendOther = useKeyMatch(SEND_OTHER);
	// This box: a session's conversation, or the one a new session in this place starts from.
	const box = [where.workspace, where.session, where.conversation].join(" ");
	const shot = useSyncExternalStore(watchShots, () => shotOf(box));
	const [done, setDone] = useState(false);
	const [told, setTold] = useState<Note>();
	const [saying, setSaying] = useState(false);
	const working = shot !== undefined;
	const waits = shot?.press !== undefined;
	const outcome = shot?.outcome;
	const state: State = working ? "working" : done ? "done" : "ready";
	const note: Note | undefined = waits && saying ? { kind: "sending" } : told;
	useEffect(() => warm(), []);
	useLayoutEffect(() => show(box), [box]);
	useEffect(() => {
		if (!done) return;
		const timer = setTimeout(() => setDone(false), TICK);
		return () => clearTimeout(timer);
	}, [done]);
	useEffect(() => {
		if (!waits) return;
		const timer = setTimeout(() => setSaying(true), UNSAID);
		return () => {
			clearTimeout(timer);
			setSaying(false);
		};
	}, [waits]);

	/** Whether what is written is a message, for a picture to go with. */
	const isMessage = (value: readonly unknown[]) => !goesAlone(value, where.session !== undefined);
	const written = () => isMessage(getValue());
	// Sent or deleted since: there is nothing left to send, and what is written next is another message. Not so in a box
	// just drawn, whose draft may only be on its way.
	const some = Composer.useValue(isMessage);
	const had = useRef(false);
	useEffect(() => {
		if (had.current && !some) {
			holdPress(box, undefined);
			setTold((shown) => (shown?.kind === "left" ? undefined : shown));
		}
		had.current = some;
	}, [some, box]);
	// As the composer reads its keys: a touch screen's Enter is a new line; the other way needs chat mode.
	const key = useEffectEvent(
		(event: KeyboardEvent, composer: Element) =>
			isQueue(event) ||
			(isSend(event) && !matchMedia("(pointer: coarse)").matches) ||
			(isSendOther(event) && composer.querySelector("[data-composer-chat-mode]") !== null),
	);
	const hold = useEffectEvent((press: Press): boolean => {
		const now = shotOf(box);
		if (now === undefined) return false;
		const holds = written();
		// A command takes the place of the message that waited, if one did.
		if (!holds) holdPress(box, undefined);
		else if (now.press === undefined) holdPress(box, press);
		return holds;
	});
	// From the tap on, before the next press can come.
	useLayoutEffect(() => {
		const composer = place && boxOf(place);
		if (!working || !composer) return;
		return holdSends(composer, { key: (event) => key(event, composer), hold });
	}, [working, place]);
	// The box may grow by a line for the chip, and the button moves up with it: the second of a double tap is no press of
	// what comes under it, the text (which would open a phone's keyboard).
	const [spot, setSpot] = useState<DOMRect>();
	useLayoutEffect(() => {
		if (!working || spot === undefined) return;
		const heard = hush(spot);
		return () => void setTimeout(heard, TICK);
	}, [working, spot]);

	/** Puts what became of the picture where it belongs. `here`: whether this box is still the one to take it. */
	const take = useEffectEvent(async (outcome: Outcome, at: Element, here: () => boolean) => {
		// The page may have drawn the box this moment: it takes files, and sends, only a little later.
		const takes = "file" in outcome && (await takesFiles(at));
		const composer = boxOf(at);
		if ("file" in outcome && takes && shotOf(box)?.press !== undefined)
			for (const until = performance.now() + SENDABLE; composer && !canSend(composer); ) {
				if (!here() || performance.now() > until) break;
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
		const now = shotOf(box);
		// Gone meanwhile: the picture waits for the box to come back.
		if (!here() || now === undefined || !composer) return;
		const message = written();
		const unsent = message && (now.unsent || now.press !== undefined);
		endShot(box);
		if ("trouble" in outcome) return setTold({ kind: outcome.trouble, file: undefined, unsent });
		if (!takes) return setTold({ kind: "nowhere", file: outcome.file, unsent });
		setDone(true);
		const ready = canSend(composer);
		attach([outcome.file]);
		if (message && now.press !== undefined && ready) pressAgain(composer, now.press);
		else if (unsent) setTold({ kind: "left" });
	});
	useEffect(() => {
		if (place === undefined || outcome === undefined) return;
		let here = true;
		void take(outcome, place, () => here);
		return () => {
			here = false;
		};
	}, [place, outcome]);

	const tap = () => {
		if (working || done || place === undefined) return;
		setTold(undefined);
		setSpot((place.querySelector("button") ?? place).getBoundingClientRect());
		// Read in the tap: the page as it looks now.
		shoot(box, (signal) => picture(t("frame"), signal));
	};
	const act = () => {
		const composer = place && boxOf(place);
		setTold(undefined);
		if (note?.kind === "left") {
			if (composer) pressAgain(composer, { kind: "send" });
		} else if (note?.kind !== "sending") tap();
		else {
			const press = shotOf(box)?.press;
			endShot(box);
			if (composer && press !== undefined) pressAgain(composer, press);
		}
	};
	const label = state === "ready" ? t("take") : state === "working" ? t("working") : t("done");
	if (place === undefined) return <span hidden ref={mark} />;
	return createPortal(
		<>
			<span className={styles.unseen} role="status">
				{state === "ready" ? null : label}
			</span>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-busy={state === "working"}
							aria-label={label}
							className={styles.button}
							data-jl-screenshot-state={state}
							hierarchy="tertiary"
							onClick={tap}
							semantic={state === "done" ? "positive" : "neutral"}
						/>
					}
				>
					{state === "done" ? <CheckIcon /> : <CameraIcon />}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup data-jl-screenshot="">{label}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			{note === undefined ? null : (
				<NotePopover
					act={act}
					anchor={place.querySelector("button") ?? place}
					key={note.kind}
					note={note}
					onClose={() => setTold(undefined)}
				/>
			)}
		</>,
		place,
	);
}

/** Makes the picture. */
async function picture(frameLabel: string, signal: AbortSignal): Promise<Outcome> {
	try {
		return { file: pictureFile(await capture({ frameLabel, signal })) };
	} catch (error) {
		if (tookTooLong(error)) return { trouble: "late" };
		// A slow connection is no fault to report, nor is one given up: the person knows.
		if (!signal.aborted) reportError("jl.screenshot: the page's picture", error);
		return { trouble: "failed" };
	}
}

/** Google's Material Symbol `photo_camera` (Apache-2.0), as Elanor draws it; Pi's own icons for plugins have no camera. */
function CameraIcon() {
	return (
		<svg aria-hidden="true" fill="currentColor" focusable="false" height={20} viewBox="0 -960 960 960" width={20}>
			<path d="M480-264q72 0 120-49t48-119q0-69-48-118.5T480-600q-72 0-120 49.5t-48 119q0 69.5 48 118.5t120 49Zm0-72q-42 0-69-28.13T384-433q0-39.9 27-67.45Q438-528 480-528t69 27.55q27 27.55 27 67.45 0 40.74-27 68.87Q522-336 480-336ZM168-144q-29 0-50.5-21.5T96-216v-432q0-29 21.5-50.5T168-720h120l72-96h240l72 96h120q29.7 0 50.85 21.5Q864-677 864-648v432q0 29-21.15 50.5T792-144H168Zm0-72h624v-432H636l-72.1-96H396l-72 96H168v432Zm312-217Z" />
		</svg>
	);
}
