// A file's diff drawn in one column (`DiffLines`), parts of it from Pi Roam's
// (github.com/earendil-works/pi, MIT; see THIRD-PARTY-NOTICES.md) without its split layout, comments and
// selection: colored where it shows, the words a changed line changed marked.

import type { CodeToken } from "@earendil-works/elanor-react";
import { CodeLines, type ShownLines, useCodeColors } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, memo, useCallback, useMemo, useState } from "react";
import styles from "./diff-lines.module.css";
import { hangStyle } from "./hanging.ts";
import type { DiffRow, ParsedPatch } from "./patch.ts";
import { type Marks, wordChanges } from "./word-diff.ts";

/** No colors for `CodeLines` itself: the rows draw their own from each side's. */
const NO_COLORS = { from: 0, lines: [] };
/** The signs of the changes, as a diff writes them. */
const SIGNS = { same: " ", add: "+", remove: "-" } as const;

export const DiffLines = memo(function DiffLines(props: {
	readonly parsed: ParsedPatch;
	readonly language: string | undefined;
}) {
	const { parsed, language } = props;
	const { rows } = parsed;
	const marks = useMemo(() => wordChanges(rows), [rows]);
	// `CodeLines` draws by index: one entry per row it draws (their text is ours to draw).
	const lines = useMemo(() => new Array<string>(rows.length).fill(""), [rows]);
	const [shown, setShown] = useState<ShownLines>();
	const before = useMemo(() => parsed.old.join("\n"), [parsed]);
	const after = useMemo(() => parsed.new.join("\n"), [parsed]);
	const oldColors = useCodeColors(before, language, sideShown(rows, "oldIndex", shown));
	const newColors = useCodeColors(after, language, sideShown(rows, "newIndex", shown));
	const line = useCallback(
		(index: number) => {
			const row = rows[index]!;
			if (row.kind === "hunk")
				// A file shown from its start needs no word on where it is.
				return index === 0 && row.oldStart <= 1 && row.newStart <= 1 ? (
					<div />
				) : (
					<div className={styles.hunk}>
						<span>{`@@ -${row.oldStart} +${row.newStart} @@`}</span>
						{row.section === "" ? null : <span>{row.section}</span>}
					</div>
				);
			const gone = row.change === "remove";
			const colors = gone ? oldColors : newColors;
			const at = gone ? row.oldIndex : row.newIndex;
			return (
				<div className={styles.row} data-change={row.change}>
					<span aria-hidden="true" className={styles.number}>
						{gone ? row.old : row.new}
					</span>
					<span aria-hidden="true" className={styles.sign}>
						{SIGNS[row.change]}
					</span>
					<Code
						marks={marks.get(index)}
						text={row.text}
						tokens={at === undefined ? undefined : colors.lines[at - colors.from]}
					/>
				</div>
			);
		},
		[rows, marks, oldColors, newColors],
	);
	const digits = { "--digits": digitsOf(rows) } as CSSProperties;
	return (
		<div className={styles.diff} data-selectable="" style={digits}>
			<CodeLines colors={NO_COLORS} line={line} lines={lines} onShown={setShown} />
		</div>
	);
});

/** The digits of the largest line number `rows` show, two at least. */
function digitsOf(rows: readonly DiffRow[]): number {
	const last = rows.findLast((row) => row.kind === "line");
	return last === undefined ? 2 : Math.max(2, String(Math.max(last.old ?? 0, last.new ?? 0)).length);
}

/** A line's code: its tokens' colors once they came (plain before), the changed words marked. */
function Code({
	text,
	tokens,
	marks,
}: {
	readonly text: string;
	readonly tokens: readonly CodeToken[] | undefined;
	readonly marks: Marks | undefined;
}) {
	const parts = useMemo(() => pieces(text, tokens, marks), [text, tokens, marks]);
	const hang = useMemo(() => hangStyle(text), [text]);
	return (
		<span className={styles.code} style={hang}>
			{parts.map((part) => {
				const Tag = part.marked ? "mark" : "span";
				const style = part.color === undefined ? undefined : { color: part.color };
				return (
					<Tag className={part.marked ? styles.word : undefined} key={part.at} style={style}>
						{part.text}
					</Tag>
				);
			})}
		</span>
	);
}

/** A run of a line's text in one color, marked or not, starting at character `at` of the line (its key). */
type Piece = {
	readonly at: number;
	readonly text: string;
	readonly color: string | undefined;
	readonly marked: boolean;
};

/** `text` cut at its tokens' and its marks' bounds (one plain piece without tokens and marks). */
function pieces(text: string, tokens: readonly CodeToken[] | undefined, marks: Marks | undefined): Piece[] {
	const colored = tokens ?? [{ content: text }];
	const cuts = marks ?? [];
	const found: Piece[] = [];
	let offset = 0;
	let mark = 0;
	for (const token of colored) {
		let start = 0;
		while (start < token.content.length) {
			const at = offset + start;
			while (mark < cuts.length && cuts[mark]![1] <= at) mark++;
			const range = cuts[mark];
			const inside = range !== undefined && range[0] <= at;
			const until = inside ? range[1] : range === undefined ? Number.POSITIVE_INFINITY : range[0];
			const end = Math.min(token.content.length, until - offset);
			found.push({ at, text: token.content.slice(start, end), color: token.color, marked: inside });
			start = end;
		}
		offset += token.content.length;
	}
	return found;
}

/** The lines of a side's code that the drawn rows `shown` hold (the first block's while `undefined`). */
function sideShown(
	rows: readonly DiffRow[],
	index: "oldIndex" | "newIndex",
	shown: ShownLines | undefined,
): ShownLines | undefined {
	if (shown === undefined) return undefined;
	const at = rows.slice(shown.from, shown.to).flatMap((row) => (row.kind === "line" ? (row[index] ?? []) : []));
	return at.length === 0 ? { from: 0, to: 0 } : { from: at[0]!, to: at.at(-1)! + 1 };
}
