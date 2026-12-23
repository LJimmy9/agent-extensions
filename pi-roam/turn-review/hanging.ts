// How far a code line's wrapped parts stand in from its first, in a narrow pane (`--hang`, the CSS): two columns past
// the line's own indent, so a wrap is told from a new line, but never so far that a deep line's rest gets no room.

import type { CSSProperties } from "react";

const TAB = 2;
const PAST = 2;
const MOST = 12;

/** The columns `text`'s wrapped parts hang by. */
export function hangOf(text: string): number {
	let columns = 0;
	for (const character of text) {
		if (character === "\t") columns += TAB - (columns % TAB);
		else if (character === " ") columns++;
		else break;
	}
	return Math.min(columns + PAST, MOST);
}

/** The same as a style of the line's code. */
export function hangStyle(text: string): CSSProperties {
	return { "--hang": `${hangOf(text)}ch` } as CSSProperties;
}
