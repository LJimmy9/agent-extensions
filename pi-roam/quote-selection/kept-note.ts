// The quote and the words of the card, kept as Pi keeps a draft: per person, device and conversation,
// written at each change. So the card is there again, words and all, once its message box is drawn anew: after another
// session was looked at, a plugin was applied, the phone was turned, or the page was loaded again.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** What a card holds; `null`: there is none. */
export type KeptNote = {
	/** The quote as Markdown, for the message, and as words, for the card. */
	readonly markdown: string;
	readonly excerpt: string;
	/** What the person wrote to it so far. */
	readonly message: string;
} | null;

/** The cards' notes, by message box (`boxKey`). The person's own words: given up last where storage is full. */
export const KeptNotes = plugin("jl.quote-selection").pageSlot<KeptNote>("note", {
	initial: null,
	stored: { version: 1, parse, evict: "last" },
});

/** The name of the message box of the conversation `where`. */
export function boxKey(where: {
	readonly workspace: string;
	readonly session?: string | undefined;
	readonly conversation?: string | undefined;
}): string {
	return [where.workspace, where.session, where.conversation].join(" ");
}

/** A stored note read back; none where it is of another shape. */
function parse(value: unknown): KeptNote | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { markdown, excerpt, message } = value as Record<string, unknown>;
	if (typeof markdown !== "string" || typeof excerpt !== "string" || typeof message !== "string") return undefined;
	return { markdown, excerpt, message };
}
