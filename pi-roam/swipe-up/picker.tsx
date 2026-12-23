// The picker's sheet: Elanor's bottom `Drawer`, pulled up by the swipe under the finger, resting at `REST` of the screen
// and, dragged on, as tall as the screen allows. Its parts are `contents.tsx`'s.
//
// Elanor's drawer brings the focus, the drag down to close, the scroll rules, the tap outside and the room for the
// keyboard; the page's sheet (`useSheet`) brings Back. What is ours is the pull that opens it (`PickerHandle`), and that
// between its two heights the sheet changes its height rather than sliding, so the bar stays at the thumb
// (`picker.module.css`, `.sheet`).

import { Drawer } from "@earendil-works/elanor-react";
import { createPortal, useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import {
	type Ref,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type Busy, Contents } from "./contents.tsx";
import { focusAfter, quietFocus } from "./focus.ts";
import { messages } from "./messages.ts";
import styles from "./picker.module.css";

/** The sheet's two heights, as parts of the room it has: at rest, and as tall as it gets. `.sheet` knows `REST` too. */
const REST = 0.6;
const TALL = 1;
const HEIGHTS = [REST, TALL];
/** In a low window (a phone on its side) there is only the tall one. */
const LOW = "(height < 35rem)";
const ONLY_TALL = [TALL];

/** The variable by which the drawer's own drags move it (px down from its height): the pull sets it as they do. */
const MOVED = "--drawer-swipe-movement-y";

/** What the swipe tells the picker. */
export type PickerHandle = {
	/** The swipe took a finger that went down at `y`; `button`: the app's own, that opens its sidebar. */
	pull(y: number, button: HTMLElement): void;
	/** The finger is at `y`. */
	follow(y: number): void;
	/** Let go: the sheet settles open, or goes back down. */
	release(opened: boolean): void;
};

type Pull = { readonly from: number; y: number };

/** The picker, kept on the page while closed so it opens with its lists there. */
export function Picker({ ref }: { readonly ref: Ref<PickerHandle> }) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const open = sheet.isOpen("picker");
	// Under the finger, or let go and waiting for its history entry: drawn already, not the page's sheet yet.
	const [pulled, setPulled] = useState(false);
	const drawn = open || pulled;
	const heights = useLow() ? ONLY_TALL : HEIGHTS;
	const [height, setHeight] = useState(REST);
	// A search, or a name being written in the list, keeps it tall whatever a drag asks (the tap on the field is one to the
	// drawer, and settles on a height).
	const [busy, setBusy] = useState<Busy>();
	const [held, hold] = useHold();
	const [shielded, shield] = useHold();
	const popup = useRef<HTMLDivElement>(null);
	const backdrop = useRef<HTMLDivElement>(null);
	const pull = useRef<Pull | undefined>(undefined);
	const menuButton = useRef<HTMLElement | undefined>(undefined);
	const before = useRef<Element | null>(null);
	const isDrawn = useRef(drawn);
	useLayoutEffect(() => {
		isDrawn.current = drawn;
	});

	/** Draws the sheet where the finger is; answers how tall it is (px), and how tall it can be. */
	const paint = useCallback((): { readonly shown: number; readonly tall: number } | undefined => {
		const element = popup.current;
		const room = element?.parentElement;
		if (!pull.current || !element || !room || element.offsetHeight === 0) return undefined;
		const { from, y } = pull.current;
		const tall = element.offsetHeight;
		const rest = Math.min(tall, (heights[0] ?? TALL) * room.offsetHeight);
		const up = Math.max(0, from - y);
		// Its edge starts at the bottom of the screen and has caught up with the finger once that went as far again.
		const shown = Math.min(tall, up + Math.min(up, room.getBoundingClientRect().bottom - from));
		element.style.transition = "none";
		element.style.setProperty(MOVED, `${rest - shown}px`);
		if (backdrop.current) {
			backdrop.current.style.transition = "none";
			backdrop.current.style.opacity = String(Math.min(1, shown / rest));
		}
		return { shown, tall };
	}, [heights]);
	// The drawer has just been drawn for the pull: where the finger is, before the browser shows it.
	useLayoutEffect(() => {
		if (pulled) paint();
	}, [pulled, paint]);

	const { open: openSheet, close } = sheet;
	useImperativeHandle(
		ref,
		(): PickerHandle => ({
			pull(y, button) {
				pull.current = { from: y, y };
				menuButton.current = button;
				before.current = document.activeElement;
				quietFocus(() => isDrawn.current);
				setHeight(REST);
				setPulled(true);
			},
			follow(y) {
				if (pull.current === undefined) return;
				pull.current.y = y;
				paint();
			},
			release(opened) {
				const at = paint();
				pull.current = undefined;
				// Its own styles again: it goes on from where the finger left it, with the drawer's own motion.
				const element = popup.current;
				element?.style.removeProperty("transition");
				backdrop.current?.style.removeProperty("transition");
				backdrop.current?.style.removeProperty("opacity");
				if (!opened) return setPulled(false);
				// Still rising: what a finger meets this soon isn't what it saw.
				hold(RISING_MS);
				element?.style.setProperty(MOVED, "0px");
				if (at !== undefined && at.shown > ((REST + TALL) / 2) * at.tall) setHeight(TALL);
				openSheet("picker", { ended: () => setPulled(false) });
			},
		}),
		[openSheet, paint, hold],
	);
	// The page's sheet from here on.
	useEffect(() => {
		if (open) setPulled(false);
	}, [open]);

	const toSidebar = useCallback(() => {
		close();
		menuButton.current?.click();
	}, [close]);
	const leaving = useRef(false);
	const forContents = useMemo(
		() => ({
			// It comes up by itself, later: a tap meant for the page must not meet its Delete.
			open: () => {
				hold(RETURN_MS);
				openSheet("picker");
			},
			leave: () => {
				shield();
				close();
			},
		}),
		[openSheet, close, shield, hold],
	);
	const wasBusy = useRef<Busy>(undefined);
	const onBusy = useCallback((now: Busy) => {
		setBusy(now);
		// After a search the list is another one, from its foot; after a rename the person goes on where they were.
		if (now === undefined && wasBusy.current === "search") setHeight(REST);
		wasBusy.current = now;
	}, []);

	return (
		<>
			{/* Over the page the sheet left for: a second tap on Delete is not one into what is there now. */}
			{shielded ? createPortal(<div aria-hidden className={styles.shield} />, document.body) : null}
			<Drawer.Root
				onOpenChange={(next) => (next ? undefined : close())}
				onSnapPointChange={(next) => (typeof next === "number" ? setHeight(next) : undefined)}
				open={drawn}
				snapPoint={busy === undefined && heights.includes(height) ? height : TALL}
				snapPoints={heights}
			>
				<Drawer.VirtualKeyboardProvider>
					<Drawer.Portal keepMounted>
						<Drawer.Backdrop className={styles.backdrop} ref={backdrop} />
						<Drawer.Viewport className={styles.viewport}>
							<Drawer.Popup
								className={styles.sheet}
								data-held={held ? "" : undefined}
								data-jl-picker={drawn ? "open" : "closed"}
								finalFocus={() => {
									const toOther = leaving.current;
									leaving.current = false;
									return toOther ? false : focusAfter(before.current, menuButton.current);
								}}
								ref={popup}
							>
								<Drawer.Title className={styles.unseen}>{t("sessions")}</Drawer.Title>
								<Contents
									drawn={drawn}
									hold={hold}
									onBusy={onBusy}
									sheet={forContents}
									toSidebar={() => {
										leaving.current = true;
										toSidebar();
									}}
								/>
							</Drawer.Popup>
						</Drawer.Viewport>
					</Drawer.Portal>
				</Drawer.VirtualKeyboardProvider>
			</Drawer.Root>
		</>
	);
}

/** How long the sheet takes no touch after something else came under the finger: longer than a double tap. */
const HOLD_MS = 600;
/** The same as a swipe lets go of the sheet: until its rows stand still, else a tap opens the one below. */
const RISING_MS = 350;
/** The same as the sheet comes up unasked, with a delete that failed: until the person has seen it. */
const RETURN_MS = 1000;

/**
 * Whether the sheet takes no touch now (`.sheet`), and what starts that anew: a second tap lands where the first one
 * did, and must not press the button that has just come there.
 */
function useHold(): readonly [boolean, (ms?: number) => void] {
	const [held, setHeld] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	const hold = useCallback((ms: number = HOLD_MS) => {
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setHeld(false), ms);
		setHeld(true);
	}, []);
	return [held, hold];
}

/** Whether the window is a low one now, following it. */
function useLow(): boolean {
	return useSyncExternalStore(followLow, () => matchMedia(LOW).matches);
}

function followLow(changed: () => void): () => void {
	const query = matchMedia(LOW);
	query.addEventListener("change", changed);
	return () => query.removeEventListener("change", changed);
}
