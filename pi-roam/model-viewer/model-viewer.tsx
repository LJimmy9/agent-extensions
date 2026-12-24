// A model file in the File pane: the engine's canvas, a line of facts and the controls under it, and a note over it of
// what the file lacks. The engine, the bytes and the view are the file's: another file, or the pane closing, lets go of
// all three. Elsewhere it is a box in a list, which it lets scroll and shares the browser's few contexts with.

import { Button, Dropdown, IconButton, Text } from "@earendil-works/elanor-react";
import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { RestartAltIcon, useAction, useMessages, useNarrowViewport, usePopup } from "@earendil-works/pi-roam/v1/web";
import type { FileViewerProps, ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ModelFacts, ModelFailure, ModelView } from "./engine/contract.ts";
import { DECODERS, modelEngine } from "./engine.ts";
import { formatOf, MODEL_MAX } from "./formats.ts";
import { inTurn, keepLive, leaveLive } from "./live.ts";
import { messages } from "./messages.ts";
import styles from "./model-viewer.module.css";

type Opened =
	| { readonly kind: "opened"; readonly view: ModelView }
	/** Put away to make room (`live.ts`): its still picture stands in its place. */
	| { readonly kind: "still"; readonly facts: ModelFacts }
	| { readonly kind: "failed"; readonly failure: ModelFailure | { kind: "tooLarge" } | { kind: "notLoaded" } };

export function ModelViewer({ file, onStatus }: FileViewerProps) {
	const { t } = useMessages(messages);
	const place = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const { opened, touch, wake } = useModel(file, stage);
	const inline = useFilledPane(place);
	const view = opened?.kind === "opened" ? opened.view : undefined;
	const { held, hold } = useHeld(place, inline, view);
	useEffect(() => {
		if (opened === undefined) return;
		if (opened.kind !== "failed") return onStatus({ kind: "shown" });
		const { failure } = opened;
		const text = {
			noWebgl: () => t("noWebgl"),
			broken: () => t("broken", failure.kind === "broken" ? failure.detail : ""),
			empty: () => t("empty"),
			elsewhere: () => t("elsewhere", failure.kind === "elsewhere" ? failure.missing : []),
			tooLarge: () => t("tooLarge", megabytes(file.size), megabytes(MODEL_MAX)),
			notLoaded: () => t("notLoaded"),
		}[failure.kind]();
		onStatus({ kind: "failed", text });
	}, [opened, onStatus, t, file]);
	const label = inline ? t("inlineCanvas", file.name) : t("canvas", file.name);
	useEffect(() => {
		if (opened === undefined || opened.kind === "failed") return;
		for (const canvas of stage.current?.querySelectorAll("canvas") ?? []) canvas.setAttribute("aria-label", label);
	}, [opened, label]);
	const facts = opened?.kind === "still" ? opened.facts : view?.facts;
	const press = () => {
		if (!inline) return;
		hold();
		if (opened?.kind === "still") wake();
		else touch();
	};
	return (
		<div className={styles.viewer} data-inline={inline ? "" : undefined} data-model-viewer="" ref={place}>
			{facts === undefined ? null : <Notes facts={facts} />}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the canvas in it takes the focus and the keys. */}
			<div
				className={styles.stage}
				data-held={inline && held ? "" : undefined}
				onClick={press}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !held) press();
				}}
				onPointerDownCapture={(event) => {
					// A mouse scrolls with its wheel, so its first drag already turns the model; a finger's may be a scroll.
					if (event.pointerType !== "touch") press();
				}}
				ref={stage}
			>
				{inline && !held && facts !== undefined ? <span className={styles.press}>{t("press")}</span> : null}
			</div>
			{facts === undefined ? null : <Bar facts={facts} view={view} />}
		</div>
	);
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/** What the file lacks, if anything. */
function Notes({ facts }: { readonly facts: ModelFacts }) {
	const { t } = useMessages(messages);
	const { missing, badPictures, unknown } = facts;
	const notes = [
		...(missing.length === 0 ? [] : [t("missing", missing)]),
		...(badPictures === 0 ? [] : [t("badPictures", badPictures)]),
		...(unknown.length === 0 ? [] : [t("unknown", unknown)]),
	];
	if (notes.length === 0) return null;
	return (
		<Text className={styles.note} data-model-note="" role="status">
			{notes.join(" ")}
		</Text>
	);
}

/** The facts, and the controls: the animations' where there are any, and Reset view. A still picture has none. */
function Bar({ facts, view }: { readonly facts: ModelFacts; readonly view: ModelView | undefined }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport() ? "" : undefined;
	const clips = view === undefined ? [] : facts.clips;
	const [clip, setClip] = useState(0);
	const [playing, setPlaying] = useState(false);
	const play = (index: number) => {
		view?.play(index);
		setPlaying(true);
	};
	const toggle = () => {
		if (!playing) return play(clip);
		view?.pause();
		setPlaying(false);
	};
	return (
		<div className={styles.bar} data-narrow={narrow}>
			<span className={styles.facts} data-model-facts="">
				{t("facts", facts, facts.size, facts.metres)}
			</span>
			{clips.length > 1 ? (
				<Clips
					clip={clip}
					names={clips}
					onPick={(index) => {
						setClip(index);
						play(index);
					}}
				/>
			) : null}
			{clips.length > 0 ? (
				<Button
					className={styles.button}
					data-model-play=""
					density="compact"
					hierarchy="tertiary"
					onClick={toggle}
				>
					{playing ? t("pause") : t("play")}
				</Button>
			) : null}
			{view === undefined ? null : (
				<IconButton
					aria-label={t("reset")}
					className={styles.button}
					data-model-reset=""
					density="compact"
					hierarchy="tertiary"
					onClick={() => view.reset()}
				>
					<RestartAltIcon />
				</IconButton>
			)}
		</div>
	);
}

/** Which of several animations plays. Its list lies over the page, outside the viewer: see `inClips`. */
function Clips({
	names,
	clip,
	onPick,
}: {
	readonly names: readonly string[];
	readonly clip: number;
	readonly onPick: (index: number) => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const items = names.map((name, index) => ({ value: index, label: name === "" ? t("clip", index + 1) : name }));
	return (
		<Dropdown.Root<number>
			items={items}
			onOpenChange={popup.onOpenChange}
			onValueChange={(next) => {
				if (next !== null && next !== clip) onPick(next);
			}}
			open={popup.open}
			value={clip}
		>
			<Dropdown.Trigger aria-label={t("animation")} className={styles.clips} data-model-clips="" variant="ghost">
				<Dropdown.Value />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal data-model-clips-list="">
				<Dropdown.Positioner align="end">
					<Dropdown.Popup>
						<Dropdown.List>
							{items.map(({ value, label }) => (
								<Dropdown.Item data-model-clip={value} key={value} value={value}>
									<Dropdown.ItemText>{label}</Dropdown.ItemText>
									<Dropdown.ItemIndicator />
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

/** Whether an event is in the list of animations: a press there leaves the model held. */
const inClips = ({ target }: Event) => target instanceof Element && target.closest("[data-model-clips-list]") !== null;

/** Whether `element` is somewhere else than in the File pane: inside a list, which the reader scrolls. */
const isInline = (element: HTMLElement) => element.closest("[data-files-shown]") === null;

/**
 * Whether the pointer and the keys are the model's. In the File pane they always are; inside a list only from a press on
 * it to a press elsewhere or Escape, so that a wheel or a swipe over it scrolls the list.
 */
function useHeld(place: RefObject<HTMLDivElement | null>, inline: boolean, view: ModelView | undefined) {
	const [held, setHeld] = useState(false);
	useLayoutEffect(() => view?.hold(!inline || held), [view, inline, held]);
	useEffect(() => {
		if (!held) return;
		const elsewhere = (event: Event) => {
			if (!place.current?.contains(event.target as Node) && !inClips(event)) setHeld(false);
		};
		const letGo = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			// The open list's own, also before it has the focus.
			if (place.current?.querySelector('[data-model-clips][aria-expanded="true"]')) return;
			// This Escape is the model's: it closes nothing around it.
			event.preventDefault();
			event.stopImmediatePropagation();
			setHeld(false);
		};
		window.addEventListener("pointerdown", elsewhere, true);
		window.addEventListener("keydown", letGo, true);
		return () => {
			window.removeEventListener("pointerdown", elsewhere, true);
			window.removeEventListener("keydown", letGo, true);
		};
	}, [held, place]);
	const hold = () => {
		// Now, not at the next render: the press that takes it is the start of a drag.
		view?.hold(true);
		setHeld(true);
	};
	return { held, hold };
}

/**
 * `file` opened in `stage`; `opened` is `undefined` while it loads. `touch` keeps it from being put away for others,
 * `wake` opens one put away again.
 */
function useModel(file: ViewedFile, stage: RefObject<HTMLDivElement | null>) {
	const action = useAction();
	const [opened, setOpened] = useState<{ readonly file: ViewedFile; readonly result: Opened }>();
	const [woken, setWoken] = useState(0);
	const still = useRef<HTMLCanvasElement>(null);
	const live = useRef<() => void>(null);
	const ask = useEffectEvent(action.overlap);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `woken` opens the file again.
	useEffect(() => {
		const host = stage.current!;
		const inline = isInline(host);
		const aborted = new AbortController();
		const { signal } = aborted;
		let view: ModelView | undefined;
		const putAway = () => {
			if (view === undefined) return;
			const picture = view.still();
			const { facts } = view;
			view.dispose();
			view = undefined;
			picture.dataset.modelStill = "";
			picture.tabIndex = 0;
			picture.setAttribute("role", "img");
			host.append(picture);
			still.current = picture;
			setOpened({ file, result: { kind: "still", facts } });
		};
		void ask((ctx) => open(file, host, inline, withAbortSignal(signal, ctx))).then((answer) => {
			const result: Opened =
				answer.kind === "done" ? answer.value : { kind: "failed", failure: { kind: "notLoaded" } };
			if (result.kind === "opened") view = result.view;
			// The place left meanwhile: nothing would let go of it later.
			if (signal.aborted) return view?.dispose();
			still.current?.remove();
			if (inline && view !== undefined) {
				live.current = putAway;
				keepLive(putAway);
			}
			setOpened({ file, result });
		});
		return () => {
			aborted.abort();
			leaveLive(putAway);
			view?.dispose();
		};
	}, [file, stage, woken]);
	useEffect(() => {
		// Another file, not the same one woken: its picture goes with it.
		void file;
		return () => still.current?.remove();
	}, [file]);
	return {
		opened: opened?.file === file ? opened.result : undefined,
		touch: () => {
			if (live.current !== null) keepLive(live.current);
		},
		wake: () => setWoken((count) => count + 1),
	};
}

async function open(file: ViewedFile, host: HTMLElement, inline: boolean, ctx: Context): Promise<Opened> {
	const format = formatOf(file.name);
	if (format === undefined) return { kind: "failed", failure: { kind: "notLoaded" } };
	if (file.size > MODEL_MAX) return { kind: "failed", failure: { kind: "tooLarge" } };
	const signal = ctx.abortSignal ?? new AbortController().signal;
	const [engine, bytes] = await Promise.all([modelEngine(), bytesOf(file, ctx)]);
	const opening = () => {
		signal.throwIfAborted();
		return engine.open(host, { bytes, format, decoders: DECODERS, signal });
	};
	return await (inline ? inTurn(opening) : opening());
}

async function bytesOf(file: ViewedFile, ctx: Context): Promise<ArrayBuffer> {
	const response = await fetch(await file.url("once", ctx), { signal: ctx.abortSignal });
	if (!response.ok) throw new Error(`The file did not download (${response.status})`);
	return await response.arrayBuffer();
}

/**
 * Makes `place` as tall as the File pane's body, which gives a viewer no height of its own. Answers whether it is
 * elsewhere (`isInline`), where the stylesheet's height stands.
 */
function useFilledPane(place: RefObject<HTMLDivElement | null>): boolean {
	const [inline, setInline] = useState(false);
	useLayoutEffect(() => {
		const viewer = place.current;
		const body = viewer?.closest<HTMLElement>("[data-files-shown]");
		if (viewer) setInline(isInline(viewer));
		if (!viewer || !body) return;
		const fill = () => {
			const { paddingTop, paddingBottom } = getComputedStyle(body);
			const height = body.clientHeight - Number.parseFloat(paddingTop) - Number.parseFloat(paddingBottom);
			if (height > 0) viewer.style.blockSize = `${height}px`;
		};
		const sizes = new ResizeObserver(fill);
		sizes.observe(body);
		fill();
		return () => sizes.disconnect();
	}, [place]);
	return inline;
}
