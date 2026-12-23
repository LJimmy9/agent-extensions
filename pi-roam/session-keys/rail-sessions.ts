// Which sessions the coding app's rail lists, in the order it shows them, read from the rail's own markup. The rail's
// rows come from hooks each level holds while it is drawn (folded levels draw nothing), so the rendered rail is the
// one place that knows exactly what the person sees: Pinned first (its own section, above the projects), then each
// open level's rows top to bottom. Place rows (projects, folders), things and archived rows are skipped; a session
// listed twice counts once, where it first shows. The rail stays mounted while the sidebar is collapsed or the phone's
// drawer is closed (only hidden), so its rows still count then, in the order the rail shows on its return.

/** The rail's scroll area: the coding frame's own (also around a replaced `RailView`). */
const RAIL = "[data-coding-rail-scroll]";
/** A row's link: a workspace row (a place or a session) carries its workspace's id. */
const ROW_LINK = "[data-coding-row]";
/** The item around a row: the tree's says what it is, Pinned lists only sessions. */
const ITEM = "[data-coding-item-of], [data-coding-pinned-item]";

/** A session row of the rail: its workspace's id and its link. */
export type RailSession = { readonly workspace: string; readonly link: HTMLElement };

/** The sessions the rail under `root` (the document: the first rail in it) lists, in the order it shows them. */
export function railSessions(root: ParentNode = document): readonly RailSession[] {
	const rail = root.querySelector(RAIL);
	if (rail === null) return [];
	const seen = new Set<string>();
	const sessions: RailSession[] = [];
	// `querySelectorAll` answers in document order: the rail's order top to bottom.
	for (const link of rail.querySelectorAll<HTMLElement>(ROW_LINK)) {
		const workspace = link.getAttribute("data-coding-row");
		if (workspace === null || workspace === "" || seen.has(workspace)) continue;
		const item = link.closest(ITEM);
		if (item === null) continue;
		const session =
			item.hasAttribute("data-coding-pinned-item") || item.getAttribute("data-coding-item-of") === "session";
		if (!session) continue;
		seen.add(workspace);
		sessions.push({ workspace, link });
	}
	return sessions;
}

/** The `n`th (from 1) session the rail lists; `undefined` where it lists fewer. */
export function nthRailSession(n: number, root: ParentNode = document): RailSession | undefined {
	if (!Number.isInteger(n) || n < 1) return undefined;
	return railSessions(root)[n - 1];
}
