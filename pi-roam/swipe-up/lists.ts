// The rules of the picker's one list of sessions: their order, how it holds still while the sheet is open, which stand
// in a project, what a search finds; and the Selection the server registers for the sidebar's marks (`server.ts`).

import type { EpochMs, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { swipeUpPlugin } from "./plugin.ts";

/**
 * Every session with the reader's marks on it (read until when, the last run's end), a page at a time. Only for those:
 * which sessions there are is `RolePlaces`' to say, whole (`sessions.ts`).
 */
export const RecentSessions = swipeUpPlugin.selection("recent-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** What the order reads of a session. */
export type Timed = { readonly id: WorkspaceId; readonly touchedAt: EpochMs };

/** The newest activity first, as the sidebar has them; by id where two are as old, so the order is always the same. */
export function newestFirst<T extends Timed>(sessions: readonly T[]): readonly T[] {
	return [...sessions].sort((a, b) => b.touchedAt - a.touchedAt || (a.id < b.id ? -1 : 1));
}

/**
 * `now` in the order of `shown` (the ids as the sheet opened), whatever moved since: nothing changes place under a
 * thumb on its way down. What came since goes last, away from the thumb, until the sheet opens again.
 */
export function steady<T>(now: readonly T[], shown: readonly string[], idOf: (item: T) => string): readonly T[] {
	const place = new Map(shown.map((id, at) => [id, at]));
	const known = now.filter((item) => place.has(idOf(item)));
	if (known.length === now.length && known.every((item, at) => at === 0 || before(known[at - 1]!, item))) return now;
	return [
		...known.sort((a, b) => place.get(idOf(a))! - place.get(idOf(b))!),
		...now.filter((item) => !place.has(idOf(item))),
	];
	function before(a: T, b: T): boolean {
		return place.get(idOf(a))! < place.get(idOf(b))!;
	}
}

/**
 * Whether a session stands in `place`'s list (`above`: the places over it, Pi first): right in it or in a project
 * inside it. Pi itself holds every session, which All shows already: of it only those right in it.
 */
export function standsIn(above: readonly WorkspaceId[], place: WorkspaceId): boolean {
	return above[0] === place ? above.length === 1 : above.includes(place);
}

/** The places' ids: those with the newest sessions first (`used`: the sessions' places, newest first), then by name. */
export function placesByUse<T extends { readonly workspace: WorkspaceId; readonly name: string }>(
	places: readonly T[],
	used: readonly WorkspaceId[],
): readonly T[] {
	const order = new Map<WorkspaceId, number>();
	for (const place of used) if (!order.has(place)) order.set(place, order.size);
	const at = (place: T) => order.get(place.workspace) ?? Number.POSITIVE_INFINITY;
	return [...places].sort((a, b) => (at(a) === at(b) ? a.name.localeCompare(b.name) : at(a) - at(b)));
}

/** What a search reads of a session. */
export type Searched = { readonly name: string; readonly placeName: string; readonly touchedAt: EpochMs };

/** `rankLabel`'s score of a substring: less is letters merely in order. */
const SUBSTRING = 50;

/**
 * Every session `query` finds, the best first and the newest first among equals: by their name, or by words of their
 * name and their place's together ("shop refund").
 */
export function search<T extends Searched>(sessions: readonly T[], query: string): readonly T[] {
	const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	const scoreOf = ({ name, placeName }: T) => {
		const score = rankLabel(query, name);
		if (score >= SUBSTRING) return score;
		const text = `${name} ${placeName}`.toLocaleLowerCase();
		return words.every((word) => text.includes(word)) ? 1 : 0;
	};
	return sessions
		.map((session) => ({ session, score: scoreOf(session) }))
		.filter(({ score }) => score > 0)
		.sort((a, b) => b.score - a.score || b.session.touchedAt - a.session.touchedAt)
		.map(({ session }) => session);
}

const MINUTE = 60_000;

/** How long before `now` `at` was, in its largest whole unit ("2m", "1h", "3d"), as the sidebar; none under a minute. */
export function ago(at: EpochMs, now: number, locale: string | undefined): string | undefined {
	const minutes = Math.floor((now - at) / MINUTE);
	if (minutes < 1) return undefined;
	const [count, unit] =
		minutes < 60
			? [minutes, "minute"]
			: minutes < 24 * 60
				? [Math.floor(minutes / 60), "hour"]
				: [Math.floor(minutes / (24 * 60)), "day"];
	return formatOf(locale, unit).format(count);
}

/** One format per language and unit, not one per row. */
const formats = new Map<string, Intl.NumberFormat>();

function formatOf(locale: string | undefined, unit: string): Intl.NumberFormat {
	const key = `${locale ?? ""}|${unit}`;
	const kept = formats.get(key);
	if (kept !== undefined) return kept;
	const format = new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "narrow" });
	formats.set(key, format);
	return format;
}
