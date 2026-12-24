// A changed file's own look, under its row while that is open: a picture drawn here (`Picture`), any other file that is
// no text by the viewer the page has for it (`Viewer`, the files plugin's `FileViewers`: a 3D model by a plugin that
// draws those). Both show the file as it is now, read as the reader reaches it (`Files`), and say so where it changed
// since. And a picture's small one in its closed row (`Thumb`).

import { Button } from "@earendil-works/elanor-react";
import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { type PlainAccess, useHeld, useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
	FilePane,
	type FileViewer,
	FileViewers,
	type ViewedFile,
	type ViewerStatus,
} from "@earendil-works/pi-roam/v1/web/files";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useLoad } from "./load.ts";
import { extensionOf, isModel, isPicture, stepped } from "./look.ts";
import { messages } from "./messages.ts";
import type { ChangedFile, FilePlace } from "./own.ts";
import styles from "./turn-review.module.css";

type Access = PlainAccess<typeof Files>;

/** The session whose files the card shows: a person reaches a machine's files from there. */
export const Previewing = createContext<WorkspaceId | undefined>(undefined);

const NO_READ = [] as const;

/** Machine `machine`'s files as the reader reaches them; what is wrong where they do not. */
function useFiles(machine: MachineId | undefined): Access | string | undefined {
	const { t } = useMessages(messages);
	const workspace = useContext(Previewing);
	const asked = workspace === undefined || machine === undefined ? undefined : { workspace, machine };
	const hold = useHeld(Files, asked, NO_READ);
	if (hold.kind === "ready") return hold.held.plain;
	if (hold.kind === "failed") return hold.error;
	return hold.kind === "unavailable" ? (hold.why ?? t("loadFailed")) : undefined;
}

/** What draws `file` here, if anything does: `picture`, a viewer of the page, or `none` for a model without one. */
export function useLook(file: ChangedFile): "picture" | "none" | FileViewer | undefined {
	const viewers = useRegistry(FileViewers);
	if (isPicture(file.path)) return "picture";
	const extension = extensionOf(file.path);
	for (const { value } of viewers?.values() ?? [])
		if (extension !== undefined && value.holds === "bytes" && value.extensions.includes(extension)) return value;
	return isModel(file.path) ? "none" : undefined;
}

/** Opens a file in the File pane; nothing for one that is gone, and where there is no pane. */
export function OpenFile({
	place,
	children,
}: {
	readonly place: FilePlace | undefined;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const open = place === undefined || side === undefined ? undefined : { side, place };
	if (open === undefined && children === undefined) return null;
	return (
		<div className={styles.bar}>
			<span>{children}</span>
			{open === undefined ? null : (
				<Button
					className={styles.quiet}
					density="compact"
					hierarchy="tertiary"
					onClick={() => open.side.open(FilePane, { machine: open.place.machine, path: open.place.path })}
				>
					{t("openFile")}
				</Button>
			)}
		</div>
	);
}

/** `file` as it is now, drawn by `look`. */
export function Preview(props: { readonly file: ChangedFile; readonly look: "picture" | "none" | FileViewer }) {
	const { t } = useMessages(messages);
	const { file, look } = props;
	const { place } = file;
	const files = useFiles(place?.machine);
	if (file.status === "deleted") return <p className={styles.note}>{t("wasDeleted")}</p>;
	if (place === undefined) return <p className={styles.note}>{t("notKnownWhere")}</p>;
	const said = look === "none" ? t("noViewer") : typeof files === "string" ? files : undefined;
	if (look === "none" || files === undefined || typeof files === "string")
		return (
			<>
				<OpenFile place={place} />
				<p className={styles.note}>{said ?? t("loading")}</p>
			</>
		);
	return <Now files={files} look={look} place={place} />;
}

/** The file at `place`, once the machine told what is there. */
function Now(props: { readonly files: Access; readonly place: FilePlace; readonly look: "picture" | FileViewer }) {
	const { t } = useMessages(messages);
	const { files, place, look } = props;
	const asked = useMemo(() => ({ files, path: place.path }), [files, place.path]);
	const found = useLoad(asked, async ({ files, path }, ctx) => {
		const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
		// With its slash: a drive's root is none without.
		return files.entry({ folder: path.slice(0, cut), name: path.slice(cut) }, ctx);
	});
	const entry = found.kind === "ready" && found.value.kind === "present" ? found.value.entry : undefined;
	const size = entry?.size;
	const file = useMemo<ViewedFile | undefined>(
		() => (size === undefined ? undefined : viewed(files, place.path, size)),
		[files, place.path, size],
	);
	if (found.kind === "loading") return <p className={styles.note}>{t("loading")}</p>;
	if (found.kind === "failed") return <Said place={place} text={found.error} />;
	if (entry === undefined || file === undefined) return <p className={styles.note}>{t("goneSince")}</p>;
	const since =
		place.stamp === null || place.stamp === `${entry.size} ${entry.modified}` ? undefined : t("changedSince");
	return look === "picture" ? (
		<Picture file={file} place={place} since={since} />
	) : (
		<Viewer file={file} key={look.viewer} place={place} since={since} viewer={look} />
	);
}

function Said({ place, text }: { readonly place: FilePlace; readonly text: string }) {
	return (
		<>
			<OpenFile place={place} />
			<p className={styles.note} role="alert">
				{text}
			</p>
		</>
	);
}

/** The file at `path` as a viewer gets it. */
function viewed(files: Access, path: string, size: number): ViewedFile {
	return {
		name: path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1),
		path,
		size,
		text: async (ctx) => {
			const content = await files.read({ path }, ctx);
			return content.kind === "text" ? content.text : undefined;
		},
		url: async (lasts, ctx) => (await files.download({ path, lasts }, ctx)).url,
		page: async (ctx) => (await files.page({ path }, ctx)).url,
	};
}

type Drawn = { readonly file: ViewedFile; readonly place: FilePlace; readonly since: string | undefined };

/** What viewer `viewer` draws. It is there while it loads and where it fails too, unseen: it says both itself. */
function Viewer({ file, place, since, viewer }: Drawn & { readonly viewer: FileViewer }) {
	const { t } = useMessages(messages);
	const [status, setStatus] = useState<ViewerStatus>({ kind: "loading" });
	const Component = viewer.component;
	return (
		<>
			<OpenFile place={place}>{since}</OpenFile>
			{status.kind === "shown" ? null : (
				<p className={styles.note} role={status.kind === "failed" ? "alert" : undefined}>
					{status.kind === "failed" ? status.text : t("loading")}
				</p>
			)}
			<div className={styles.viewer} data-review-viewer={viewer.viewer} hidden={status.kind !== "shown"}>
				<Component file={file} onStatus={setStatus} />
			</div>
		</>
	);
}

/** A picture, as wide as the card at most; a small one in whole steps larger, its pixels sharp. */
function Picture({ file, place, since }: Drawn) {
	const { t } = useMessages(messages);
	const bytes = useLoad(file, bytesOf);
	const blob = bytes.kind === "ready" ? bytes.value : undefined;
	const [src, setSrc] = useState<string>();
	const [size, setSize] = useState<{ readonly width: number; readonly height: number }>();
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if (blob === undefined) return;
		const url = URL.createObjectURL(blob);
		setSrc(url);
		return () => URL.revokeObjectURL(url);
	}, [blob]);
	const stage = useRef<HTMLDivElement>(null);
	const room = useRoom(stage);
	if (bytes.kind === "failed" || failed)
		return <Said place={place} text={bytes.kind === "failed" ? bytes.error : t("noPicture")} />;
	const shown = size === undefined ? undefined : stepped(size, room, devicePixelRatio);
	return (
		<>
			<OpenFile place={place}>
				{[size === undefined ? "" : `${size.width} × ${size.height}`, since].filter(Boolean).join(" · ")}
			</OpenFile>
			<div className={styles.stage} ref={stage}>
				{src === undefined ? (
					<p>{t("loading")}</p>
				) : (
					<img
						alt={file.name}
						data-review-picture=""
						data-sharp={shown?.sharp ? "" : undefined}
						hidden={shown === undefined}
						onError={() => setFailed(true)}
						onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
							setSize({ width, height })
						}
						src={src}
						style={shown === undefined ? undefined : { inlineSize: shown.width, blockSize: shown.height }}
					/>
				)}
			</div>
		</>
	);
}

/** The room for a picture on `stage`: its width, and what the card's scroll leaves under a row and the bar. */
function useRoom(stage: { readonly current: HTMLElement | null }) {
	const [room, setRoom] = useState({ width: 0, height: 0 });
	useLayoutEffect(() => {
		const element = stage.current;
		const body = element?.closest<HTMLElement>("[data-review-body]");
		if (element === null || element === undefined) return;
		const measure = () => {
			const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(element);
			// Closed or behind the other tab it has none: as it was.
			if (element.clientWidth === 0) return;
			const width =
				element.clientWidth - Number.parseFloat(paddingInlineStart) - Number.parseFloat(paddingInlineEnd);
			// By the window, as the card grows with what is in it.
			const height = Math.max(LOW, Math.min(HIGH, Math.max(body?.clientHeight ?? 0, innerHeight * SHARE) - AROUND));
			setRoom((was) => (was.width === width && was.height === height ? was : { width, height }));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [stage]);
	return room;
}

/** The least and most height of a picture (px), the share of the window it may take, and what stands around it. */
const LOW = 120;
const HIGH = 420;
const SHARE = 0.55;
const AROUND = 120;

async function bytesOf(file: Pick<ViewedFile, "url">, ctx: Context): Promise<Blob> {
	const answer = await fetch(await file.url("once", ctx), { signal: ctx.abortSignal ?? null });
	if (!answer.ok) throw new Error(`${answer.status} ${answer.statusText}`);
	return answer.blob();
}

/**
 * The largest file a small picture is made of (bytes), its side (px, as large as the icon's tile), and how long its row
 * is in sight before.
 */
const THUMB_MAX = 2_000_000;
const THUMB = 32;
const IN_SIGHT_MS = 150;

/** A picture's small one, once its row is in sight, else `children`: its bytes are let go once it is drawn. */
export function Thumb({ file, children }: { readonly file: ChangedFile; readonly children: ReactNode }) {
	const { place } = file;
	const small = Number.parseInt(place?.stamp ?? "", 10) <= THUMB_MAX;
	if (place === undefined || !small || !isPicture(file.path)) return children;
	return <Small place={place}>{children}</Small>;
}

function Small({ place, children }: { readonly place: FilePlace; readonly children: ReactNode }) {
	const files = useFiles(place.machine);
	const [seen, setSeen] = useState(false);
	const [drawn, setDrawn] = useState(false);
	const canvas = useRef<HTMLCanvasElement>(null);
	const watch = useCallback((element: HTMLSpanElement | null) => {
		if (element === null) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const observer = new IntersectionObserver(([entry]) => {
			clearTimeout(timer);
			if (entry?.isIntersecting) timer = setTimeout(() => setSeen(true), IN_SIGHT_MS);
		});
		observer.observe(element);
		return () => {
			clearTimeout(timer);
			observer.disconnect();
		};
	}, []);
	const asked = typeof files === "object" && seen ? files : undefined;
	return (
		<span className={styles.thumb} data-drawn={drawn ? "" : undefined} ref={watch}>
			{drawn ? null : children}
			<canvas data-review-thumb="" hidden={!drawn} ref={canvas} />
			{asked === undefined || drawn ? null : (
				<Draw canvas={canvas} files={asked} onDrawn={() => setDrawn(true)} path={place.path} />
			)}
		</span>
	);
}

/** Draws the picture at `path` on `canvas`, in its turn; one that can't be read or drawn is left. */
function Draw(props: {
	readonly canvas: { readonly current: HTMLCanvasElement | null };
	readonly files: Access;
	readonly path: string;
	readonly onDrawn: () => void;
}) {
	const { canvas, files, path, onDrawn } = props;
	const asked = useMemo(() => ({ files, path }), [files, path]);
	const loaded = useLoad(asked, async ({ files, path }, ctx) => {
		const picture = await inTurn(async () => {
			ctx.abortSignal?.throwIfAborted();
			return createImageBitmap(await bytesOf(viewed(files, path, 0), ctx));
		});
		const element = canvas.current;
		const pen = element?.getContext("2d");
		if (element && pen) {
			const side = Math.round(THUMB * devicePixelRatio);
			element.width = element.height = side;
			const scale = Math.min(side / picture.width, side / picture.height);
			const [width, height] = [picture.width * scale, picture.height * scale];
			pen.imageSmoothingEnabled = scale < 1;
			pen.imageSmoothingQuality = "high";
			pen.drawImage(picture, (side - width) / 2, (side - height) / 2, width, height);
		}
		picture.close();
	});
	const done = loaded.kind === "ready";
	useEffect(() => {
		if (done) onDrawn();
	});
	return null;
}

/** How many small pictures load at once, over the page. */
const AT_ONCE = 4;
let loading = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
	// The one that ends hands its place on.
	if (loading >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
	else loading++;
	try {
		return await work();
	} finally {
		const next = waiting.shift();
		if (next === undefined) loading--;
		else next();
	}
}
