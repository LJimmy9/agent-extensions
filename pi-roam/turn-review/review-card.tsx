// The review card: over the message box, all of a turn's diffs in one scroll, or its tool calls. What a thumb needs is
// at its foot: the two tabs and Close. Each file and call has a comment button (`comment-box.tsx`).

import { Button, IconButton, SegmentedControl } from "@earendil-works/elanor-react";
import {
	BuildIcon,
	ChevronRightIcon,
	CloseIcon,
	CodeIcon,
	CodeText,
	codeLanguage,
	DataObjectIcon,
	DescriptionIcon,
	DraftIcon,
	DrawIcon,
	EditIcon,
	ExpandMoreIcon,
	type Held,
	ImageIcon,
	MenuBookIcon,
	PublicIcon,
	SearchIcon,
	SettingsIcon,
	ShapesIcon,
	SmartToyIcon,
	TerminalIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComponentType,
	type ReactNode,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { callReference, fileReference } from "./comment.ts";
import { useComment } from "./comment-box.tsx";
import { DiffLines } from "./diff-lines.tsx";
import { type FileKind, fileKindOf, type Kind, kindOf, kindOfScript, lasted, originOf, paceOf } from "./kinds.ts";
import { useLoad } from "./load.ts";
import { messages } from "./messages.ts";
import type { ChangedFile, Missed, ScriptCall, Turn, TurnCall, TurnReview } from "./own.ts";
import { parsePatch } from "./patch.ts";
import { OpenFile, Preview, Thumb, useLook } from "./preview.tsx";
import { ScrollRail } from "./scroll-rail.tsx";
import styles from "./turn-review.module.css";
import { failuresOf, lineOf } from "./turns.ts";
import { Lines } from "./web.tsx";

export type Tab = "files" | "calls";
type Reads = NonNullable<Held<typeof TurnReview>["can"]["read"]>;

/** The card's distance to the message box and to the view's top, and its least height (px). */
const GAP = 8;
const LEAST = 170;
/** The most of the view's height it takes. */
const SHARE = 0.72;
/** Lines of a call's text shown before a press. */
const TEXT_LINES = 40;

export function ReviewCard(props: {
	readonly turn: Turn;
	readonly tab: Tab;
	/** Each time it grows, the first call that failed is opened and scrolled to. */
	readonly found: number;
	/** Reads the turn; it stays while the session's worker is out of reach. */
	readonly held: Reads;
	readonly scope: Element;
	readonly onTab: (tab: Tab) => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const { turn, tab, found, held, scope, onTab, onClose } = props;
	const { entry } = turn;
	const card = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	usePlace(card, scope);
	usePressOutside(card, onClose);
	// A tab once drawn stays as it was left: what is open in it, a comment begun, and where it was scrolled to.
	const [drawn, setDrawn] = useState<ReadonlySet<Tab>>(() => new Set([tab]));
	if (!drawn.has(tab)) setDrawn(new Set([...drawn, tab]));
	const scrolled = useRef(new Map<Tab, number>());
	useLayoutEffect(() => {
		const element = body.current;
		const { current: places } = scrolled;
		element?.scrollTo(0, places.get(tab) ?? 0);
		const keep = () => void (element !== null && places.set(tab, element.scrollTop));
		element?.addEventListener("scroll", keep);
		return () => element?.removeEventListener("scroll", keep);
	}, [tab]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: for each tab.
	useEffect(() => {
		if (!matchMedia("(pointer: coarse)").matches) body.current?.focus({ preventScroll: true });
	}, [tab]);
	const { missed = [] } = turn;
	const tabs: (readonly [Tab, string])[] = [
		...((turn.files ?? 0) === 0 && missed.length === 0 ? [] : ([["files", t("files", turn.files ?? 0)]] as const)),
		...(turn.calls === 0 ? [] : ([["calls", t("calls", turn.calls)]] as const)),
	];
	return (
		<div
			aria-label={t("card")}
			className={styles.card}
			onKeyDown={(event) => {
				event.stopPropagation();
				if (event.key === "Escape") onClose();
			}}
			onMouseDown={(event) => event.stopPropagation()}
			onPointerDown={(event) => event.stopPropagation()}
			ref={card}
			role="dialog"
		>
			<div className={styles.view}>
				<div className={styles.body} data-review-body="" ref={body} tabIndex={-1}>
					<div hidden={tab !== "files"}>
						{drawn.has("files") ? (
							<>
								{missed.map((one) => (
									<NotSeen key={`${one.why} ${one.folder}`} missed={one} />
								))}
								{turn.files === 0 ? null : <Files entry={entry} held={held} />}
							</>
						) : null}
					</div>
					<div hidden={tab !== "calls"}>
						{drawn.has("calls") ? <Calls entry={entry} found={found} held={held} /> : null}
					</div>
				</div>
				<ScrollRail body={body} />
			</div>
			<div className={styles.dock}>
				<SegmentedControl.Root<Tab>
					aria-label={t("shown")}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined) onTab(next);
					}}
					value={[tab]}
				>
					{tabs.map(([name, label]) => (
						<SegmentedControl.Item className={styles.tab} key={name} value={name}>
							<span>
								{label}
								{name === "files" || turn.failed === 0 ? null : (
									<>
										, <span className={styles.removed}>{t("failedCount", turn.failed)}</span>
									</>
								)}
							</span>
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
				<IconButton aria-label={t("close")} className={styles.close} density="default" onClick={onClose}>
					<CloseIcon />
				</IconButton>
			</div>
		</div>
	);
}

/** Keeps the card right over the message box of `scope`, as wide as it, and no higher than there is room. */
function usePlace(card: { readonly current: HTMLElement | null }, scope: Element): void {
	useLayoutEffect(() => {
		scope.setAttribute("data-turn-review-open", "");
		const place = () => {
			const box = scope.querySelector("[data-composer]")?.getBoundingClientRect();
			const around = scope.getBoundingClientRect();
			if (card.current === null || box === undefined || box.width === 0) return;
			const { style } = card.current;
			// A look may put the message box elsewhere, under the view and wider than it: then the card is at the view's foot.
			const apart = box.top >= around.bottom;
			const foot = apart ? around.bottom : box.top;
			const inset = apart ? GAP : 0;
			const left = Math.max(box.left, around.left + inset);
			style.left = `${left - around.left}px`;
			style.width = `${Math.min(box.right, around.right - inset) - left}px`;
			style.bottom = `${around.bottom - foot + GAP}px`;
			const room = foot - Math.max(around.top, 0) - 2 * GAP;
			style.maxHeight = `${Math.max(LEAST, Math.min(room, around.height * SHARE))}px`;
		};
		place();
		// In the next frame: placing changes sizes others watch.
		let frame = 0;
		const observer = new ResizeObserver(() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(place);
		});
		observer.observe(scope);
		const box = scope.querySelector("[data-composer]");
		if (box !== null) observer.observe(box);
		const foot = scope.querySelector("[data-main-foot]");
		if (foot !== null) observer.observe(foot);
		return () => {
			scope.removeAttribute("data-turn-review-open");
			observer.disconnect();
			cancelAnimationFrame(frame);
		};
	}, [card, scope]);
}

/** What belongs to the card outside it: the counts, which open and close it. */
const OURS = "[data-turn-review-counts]";
/** What tells a tap from a scroll, a text selected or a long press: how far (px) and how long (ms). */
const TAP_FAR = 10;
const TAP_LONG = 500;

/**
 * Closes the card at a press anywhere else, which does there what it always does. A comment begun keeps the
 * card. By pointers, as a phone tells no click on what nothing listens to.
 */
function usePressOutside(card: { readonly current: HTMLElement | null }, close: () => void): void {
	const onOutside = useEffectEvent(close);
	useEffect(() => {
		let from: { readonly x: number; readonly y: number; readonly at: number } | undefined;
		const down = (event: globalThis.PointerEvent) => {
			const { target } = event;
			const outside =
				target instanceof Element && card.current?.contains(target) === false && target.closest(OURS) === null;
			from = outside && event.button === 0 ? { x: event.clientX, y: event.clientY, at: event.timeStamp } : undefined;
		};
		const up = (event: globalThis.PointerEvent) => {
			const start = from;
			from = undefined;
			if (start === undefined || event.timeStamp - start.at > TAP_LONG) return;
			if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_FAR) return;
			const begun = card.current?.querySelectorAll<HTMLTextAreaElement>("[data-review-comment] textarea") ?? [];
			if (Array.from(begun).some((field) => field.value.trim() !== "")) return;
			onOutside();
		};
		const cancel = () => {
			from = undefined;
		};
		document.addEventListener("pointerdown", down, true);
		document.addEventListener("pointerup", up, true);
		document.addEventListener("pointercancel", cancel, true);
		return () => {
			document.removeEventListener("pointerdown", down, true);
			document.removeEventListener("pointerup", up, true);
			document.removeEventListener("pointercancel", cancel, true);
		};
	}, [card]);
}

/** What the server answers for turn `entry`, drawn; a note while it loads, where it fails or there is nothing. */
function Loaded<T>(props: {
	readonly entry: number;
	readonly load: (entry: number, ctx: Parameters<Reads["files"]>[1]) => Promise<readonly T[]>;
	readonly children: (items: readonly T[]) => ReactNode;
}) {
	const { t } = useMessages(messages);
	const [tries, setTries] = useState(0);
	const key = useMemo(() => ({ entry: props.entry, tries }), [props.entry, tries]);
	const loaded = useLoad(key, ({ entry }, ctx) => props.load(entry, ctx));
	if (loaded.kind === "loading") return <p className={styles.note}>{t("loading")}</p>;
	if (loaded.kind === "failed")
		return (
			<div className={styles.note}>
				<p>{t("loadFailed")}</p>
				<More onPress={() => setTries(tries + 1)}>{t("retry")}</More>
			</div>
		);
	return loaded.value.length === 0 ? <p className={styles.note}>{t("nothing")}</p> : props.children(loaded.value);
}

/** What the list below may lack. */
function NotSeen({ missed: { why, folder, count } }: { readonly missed: Missed }) {
	const { t } = useMessages(messages);
	return (
		<p className={`${styles.note} ${styles.missed}`} data-review-missed={why}>
			{t("missed", why, folder, count)}
		</p>
	);
}

function Files({ entry, held }: { readonly entry: number; readonly held: Reads }) {
	return (
		<Loaded entry={entry} load={(entry, ctx) => held.files({ entry }, ctx)}>
			{(files: readonly ChangedFile[]) =>
				files.map((file, at) => <FileRow file={file} key={`${at} ${file.path}`} />)
			}
		</Loaded>
	);
}

/** A changed file: a line, opened for its diff, or for the file itself where that is no text. */
function FileRow({ file }: { readonly file: ChangedFile }) {
	const { t } = useMessages(messages);
	const { path, previous, status, added, removed } = file;
	const name = nameOf(path);
	const folder = path.slice(0, -name.length - 1);
	const about = [status === "modified" ? "" : t(status), previous ?? folder];
	const head = (
		<>
			<Mark Icon={FILE_ICONS[fileKindOf(path)]} tone={status} within={(icon) => <Thumb file={file}>{icon}</Thumb>} />
			<span className={styles.name}>
				<strong data-gone={status === "deleted" ? "" : undefined}>{name}</strong>
				<small>{about.filter(Boolean).join(" · ")}</small>
			</span>
			<Lines added={added} removed={removed} />
		</>
	);
	const comment = useComment(path, name, fileReference(file));
	return (
		<section data-review-name={name}>
			<Fold comment={comment} head={head} headClass={styles.head}>
				{(open) => <FileBody file={file} open={open} />}
			</Fold>
		</section>
	);
}

/** What is under a file's row. A file drawn here is there only while the row is `open`: closing lets go of it. */
function FileBody({ file, open }: { readonly file: ChangedFile; readonly open: boolean }) {
	const { t } = useMessages(messages);
	const look = useLook(file);
	const [asText, setAsText] = useState(false);
	const text = useMemo(() => !file.cut && parsePatch(file.patch).rows.length > 0, [file]);
	if (look === undefined)
		return (
			<>
				<OpenFile place={file.place} />
				<FileDiff file={file} />
			</>
		);
	return (
		<>
			{open ? <Preview file={file} look={look} /> : null}
			{text && !asText ? <More onPress={() => setAsText(true)}>{t("showText")}</More> : null}
			{asText ? <FileDiff file={file} /> : null}
		</>
	);
}

function FileDiff({ file: { path, status, patch, cut, unseen } }: { readonly file: ChangedFile }) {
	const { t } = useMessages(messages);
	const parsed = useMemo(() => (cut ? undefined : parsePatch(patch)), [cut, patch]);
	if (unseen) return <p className={styles.note}>{t(status === "deleted" ? "unseenDeleted" : "unseen")}</p>;
	if (parsed === undefined) return <p className={styles.note}>{t("tooLong")}</p>;
	if (parsed.rows.length === 0) return <p className={styles.note}>{t("noText")}</p>;
	return <DiffLines language={codeLanguage(path)} parsed={parsed} />;
}

function Calls(props: { readonly entry: number; readonly found: number; readonly held: Reads }) {
	const { entry, found, held } = props;
	return (
		<Loaded entry={entry} load={(entry, ctx) => held.calls({ entry }, ctx)}>
			{(calls: readonly TurnCall[]) => {
				const first = calls.find(({ status, calls }) => failuresOf(status === "error", calls) > 0);
				return calls.map((call) => <Call call={call} found={call === first ? found : 0} key={call.id} />);
			}}
		</Loaded>
	);
}

/** A call the agent made: a line, opened for its input and output, or for the calls a script made and its texts. */
function Call({ call, found }: { readonly call: TurnCall; readonly found: number }) {
	const { t } = useMessages(messages);
	const { script, name, title, input, output, calls } = call;
	// Not whether the script itself failed: its row says that at its end.
	const failed = failuresOf(false, calls);
	const first = calls.findIndex(({ status }) => status === "error");
	const line = title === "" ? lineOf(input) : title;
	const kind = script ? kindOfScript(calls.map((one) => one.name)) : kindOf(name);
	const head = (
		<>
			<Mark Icon={ICONS[kind]} tone={kind} />
			<span className={styles.name}>
				<strong data-code={script || line === "" ? undefined : ""}>
					{line === "" ? originOf(name).tool : line}
				</strong>
				{script ? (
					<From failed={failed} names={calls.length === 0 ? [name] : calls.map((one) => one.name)}>
						{t("script", calls.length)}
					</From>
				) : (
					<From names={[name]}>{originOf(name).tool}</From>
				)}
			</span>
			<Outcome call={call} />
		</>
	);
	const comment = useComment(call.id, line === "" ? originOf(name).tool : line, callReference(call, line));
	return (
		<section data-review-name={line === "" ? name : line}>
			<Fold comment={comment} found={found} head={head} headClass={styles.head}>
				{script ? (
					<div className={styles.parts}>
						{calls.map((one, at) => (
							<Nested
								call={one}
								found={at === first ? found : 0}
								// biome-ignore lint/suspicious/noArrayIndexKey: a script's calls are told apart by their order only.
								key={at}
								row={`${call.id} ${at}`}
								script={line}
							/>
						))}
						<Fold head={t("code")} headClass={styles.sub}>
							<Text language="javascript" text={input} />
						</Fold>
						{output === "" ? null : (
							// Where a script that failed by itself says why.
							<Fold found={failed === 0 ? found : 0} head={t("returned")} headClass={styles.sub}>
								<Text text={output} />
							</Fold>
						)}
					</div>
				) : (
					<div className={styles.parts}>
						{input === line ? null : <Text text={input} />}
						<Text text={output === "" ? t("noText") : output} />
					</div>
				)}
			</Fold>
		</section>
	);
}

/** A call a script made: its line, opened for the whole of its input and why it failed. */
function Nested(props: {
	readonly call: ScriptCall;
	readonly found: number;
	readonly row: string;
	readonly script: string;
}) {
	const { call, found, row, script } = props;
	const { t } = useMessages(messages);
	const { name, input, error } = call;
	const line = input === "" ? originOf(name).tool : lineOf(input);
	const comment = useComment(row, line, callReference(call, line, script));
	const head = (
		<>
			<Mark Icon={ICONS[kindOf(name)]} tone={kindOf(name)} />
			<span className={styles.name}>
				<strong data-code="">{line}</strong>
				<From names={[name]}>{originOf(name).tool}</From>
			</span>
			<Outcome call={call} />
		</>
	);
	return (
		<Fold comment={comment} found={found} head={head} headClass={styles.sub}>
			{input === "" ? null : <Text text={input} />}
			{error === "" ? null : <Text text={error} />}
			<p>{t("noOutput")}</p>
		</Fold>
	);
}

/** A row that opens what is under it; closed at first. That is drawn once opened, and stays, a comment begun in it too. */
function Fold(props: {
	readonly head: ReactNode;
	readonly headClass: string | undefined;
	readonly comment?: ReturnType<typeof useComment>;
	/** Each time it grows, the row opens and comes into view. */
	readonly found?: number;
	readonly children: ReactNode | ((open: boolean) => ReactNode);
}) {
	const { head, headClass, comment, found = 0, children } = props;
	const [open, setOpen] = useState(false);
	const [drawn, setDrawn] = useState(false);
	const fold = useRef<HTMLDivElement>(null);
	const [seen, setSeen] = useState(0);
	if (seen !== found) {
		setSeen(found);
		if (found > 0) {
			setOpen(true);
			setDrawn(true);
		}
	}
	// After the card is placed and its tab scrolled to where it was. A script leaves it to the row found in it.
	useEffect(() => {
		if (found === 0) return;
		const frame = requestAnimationFrame(() => {
			if (fold.current?.querySelector("[data-open]") === null) fold.current.scrollIntoView({ block: "nearest" });
		});
		return () => cancelAnimationFrame(frame);
	}, [found]);
	useLayoutEffect(() => {
		// Closed from deep in a long one, its row stays in view.
		if (drawn && !open) fold.current?.scrollIntoView({ block: "nearest" });
	}, [drawn, open]);
	return (
		<div className={styles.fold} data-open={open ? "" : undefined} ref={fold}>
			<div className={headClass}>
				<div className={styles.row}>
					<button
						aria-expanded={open}
						className={styles.opener}
						onClick={() => {
							setOpen(!open);
							setDrawn(true);
						}}
						type="button"
					>
						<span aria-hidden="true" className={styles.chevron}>
							{open ? <ExpandMoreIcon /> : <ChevronRightIcon />}
						</span>
						{head}
					</button>
					{comment?.button}
				</div>
				{comment?.box}
			</div>
			{drawn ? <div hidden={!open}>{typeof children === "function" ? children(open) : children}</div> : null}
		</div>
	);
}

const ICONS: Readonly<Record<Kind, ComponentType>> = {
	command: TerminalIcon,
	read: DescriptionIcon,
	edit: EditIcon,
	script: CodeIcon,
	web: PublicIcon,
	search: SearchIcon,
	agent: SmartToyIcon,
	made: ShapesIcon,
	docs: MenuBookIcon,
	pi: SettingsIcon,
	other: BuildIcon,
};

const FILE_ICONS: Readonly<Record<FileKind, ComponentType>> = {
	code: CodeIcon,
	data: DataObjectIcon,
	text: DescriptionIcon,
	style: DrawIcon,
	image: ImageIcon,
	script: TerminalIcon,
	file: DraftIcon,
};

/** A row's icon: what it is by its shape, and by its color the kind of tool or what happened to the file. */
function Mark(props: {
	readonly Icon: ComponentType;
	readonly tone: Kind | ChangedFile["status"];
	/** What stands in the icon's place, given the icon. */
	readonly within?: (icon: ReactNode) => ReactNode;
}) {
	const { Icon, tone, within } = props;
	return (
		<span aria-hidden="true" className={styles.icon} data-tone={tone}>
			{within === undefined ? <Icon /> : within(<Icon />)}
		</span>
	);
}

/** The line under a call: who gives its tools, before their name, and how many of a script's calls failed. */
function From(props: { readonly names: readonly string[]; readonly failed?: number; readonly children: ReactNode }) {
	const { names, failed = 0, children } = props;
	const { t } = useMessages(messages);
	const all = [...new Set(names.map((name) => originOf(name).from))];
	// Two, and how many more: a phone's line has no room for all.
	const more = all.length - 2;
	return (
		<small className={styles.about}>
			<span>
				{all.slice(0, 2).map((from) => (
					<b className={styles.from} key={from}>
						{from}
					</b>
				))}
				{more > 0 ? <b className={styles.from}>+{more}</b> : null}
				{children}
				{failed === 0 ? null : ", "}
			</span>
			{failed === 0 ? null : <span className={styles.removed}>{t("failedCount", failed)}</span>}
		</small>
	);
}

/** Whether a call failed, and how long it took. */
function Outcome({ call: { status, ms } }: { readonly call: Pick<TurnCall, "status" | "ms"> }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.outcome}>
			{status === "error" ? <span className={styles.removed}>{t("failed")}</span> : null}
			{status === "cancelled" ? <span>{t("cancelled")}</span> : null}
			{ms === null ? null : <span data-pace={status === "ok" ? paceOf(ms) : undefined}>{lasted(ms)}</span>}
		</span>
	);
}

/** A call's text, its first lines until the rest is asked for. */
function Text({ text, language }: { readonly text: string; readonly language?: string | undefined }) {
	const { t } = useMessages(messages);
	const [all, setAll] = useState(false);
	const lines = useMemo(() => text.split("\n"), [text]);
	const whole = all || lines.length <= TEXT_LINES;
	return (
		<div>
			<pre className={styles.text} data-selectable="">
				<CodeText code={whole ? text : lines.slice(0, TEXT_LINES).join("\n")} language={language} />
			</pre>
			{whole ? null : <More onPress={() => setAll(true)}>{t("showLines", lines.length)}</More>}
		</div>
	);
}

/** A press for more of what stands above it. */
function More({ onPress, children }: { readonly onPress: () => void; readonly children: ReactNode }) {
	return (
		<Button className={`${styles.quiet} ${styles.more}`} density="compact" hierarchy="tertiary" onClick={onPress}>
			{children}
		</Button>
	);
}

function nameOf(path: string): string {
	return path.slice(path.lastIndexOf("/") + 1);
}
