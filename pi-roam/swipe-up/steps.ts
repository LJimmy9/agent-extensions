// The plain rules of a session that is gone (`leave.ts`): which steps of the history still show it, which step to go on
// to instead, and whether an unsent message to it is kept in the browser.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";

/** Deleted sessions, each with the place it was in, the last one first. */
export type Gone = readonly (readonly [session: string, place: string])[];

/** The place of the deleted session that address `path` shows; `undefined`: it shows none. */
export function placeOfGone(path: string, gone: Gone): WorkspaceId | undefined {
	const ids = path.split("/");
	return gone.find(([session]) => ids.includes(session))?.[1] as WorkspaceId | undefined;
}

/** The first step from `at`, going `onward`, that shows no deleted session (`shows`); `undefined`: there is none. */
export function stepPast<T>(
	steps: readonly T[],
	at: number,
	onward: 1 | -1,
	shows: (step: T) => boolean,
): T | undefined {
	for (let next = at + onward; next >= 0 && next < steps.length; next += onward) {
		const step = steps[next]!;
		if (!shows(step)) return step;
	}
	return undefined;
}

/** The name in which Pi keeps a person's unsent messages in the browser, before the session and its conversation. */
const DRAFTS = ":pi.transcript.draft:";

/**
 * Whether `records` (the browser's storage, by name) keep an unsent message to `session`, in any of its conversations.
 * What can't be read counts as none.
 */
export function keepsDraft(records: Iterable<readonly [name: string, record: string]>, session: string): boolean {
	for (const [name, record] of records) {
		if (!name.includes(DRAFTS) || !name.includes(`:${session}/`)) continue;
		try {
			const { value } = JSON.parse(record) as { readonly value?: unknown };
			// Words, or a chip: a file, a mention.
			if (Array.isArray(value) && value.some((part) => typeof part !== "string" || part.trim() !== "")) return true;
		} catch {
			// Another version's, or no record of Pi's.
		}
	}
	return false;
}
