// Where the plugin's parts look on the page: the coding app's session frame and the vcs plugin's Changes pane in it.

import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";

/** The coding app's session frame: its conversations' views and its side area's panes, the Changes pane among them. */
export const FRAME = "[data-coding-session]";
/** The Changes pane in the frame's side area: the view of the vcs plugin's side entry (`side:<part>`). */
export const CHANGES = `[data-coding-view="side:${ChangesPaneToken.part}"]`;
/**
 * Where files are picked together: a side of the changes plugin's pane (its changes, and the folder's files), else the
 * whole pane. The side out of sight keeps its picks (`hidden`).
 */
export const PICKED_IN = `${CHANGES} [data-changes-view], ${CHANGES}:not(:has([data-changes-view]))`;
/** The changes plugin's side with the folder's files, while it shows. */
export const FILES_SIDE = '[data-changes-view="files"]:not([hidden])';
/** Asks that side to close every row: an event on its tree (`[data-changes-tree]`). */
export const COLLAPSE_ASKED = "jl.changes:collapse";
/** Told on a side as it shows in the other's place; it bubbles. */
export const SIDE_SHOWN = "jl.changes:side";
/** Set on a Changes pane's list of diffs drawn as one list with its file tree (`inline-tree.ts`). */
export const LIST = "data-quote-files-list";
/** Set on a file's section in that list: its place in the tree's order. */
export const AT = "data-quote-files-at";
/** Set on a file's section in that list while a folder around it is closed. */
export const AWAY = "data-quote-files-away";
/**
 * What the changes plugin's pane (`plugins/changes`, `commit-card.tsx`) and the files' bar say to each other, on the
 * pane's element: that it can commit (`ready`, `open` while its card shows), what to commit, and what was committed.
 */
export const COMMIT_MARK = "data-changes-commit";
export const COMMIT_ASKED = "jl.changes:commit";
export const COMMITTED = "jl.changes:committed";
/** A part of another plugin's beside a composer that is quoted from as the Changes pane is: diffs, or words. */
export const REGION = "[data-quote-region]";
/**
 * Told by such a part as lines are picked in it, on an element of it and bubbling: `detail.range`, `null` for none. They
 * are offered like a selection. And told to it once they were quoted, or the quote was cancelled.
 */
export const PICKED = "jl.quote-selection:picked";
export const QUOTED = "jl.quote-selection:quoted";
