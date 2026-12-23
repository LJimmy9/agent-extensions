// The pictures being made, each known by the conversation whose message box it was tapped above, never by the camera
// that made it: the person may go to another session and come back meanwhile, and the page may draw a box anew (another
// plugin's reload does). Whichever camera shows for that conversation says that a picture is being made, holds its
// sends, and puts the picture in. One picture at a time per box; it is done once it is in the message.

import type { Press } from "./hold.ts";

/** Why there is no picture: it couldn't be made, or took too long. */
export type Trouble = "failed" | "late";
/** What became of a picture. */
export type Outcome = { readonly file: File } | { readonly trouble: Trouble };

export type Shot = {
	/** Gives the picture up; also what tells this picture from the box's next one. */
	readonly over: AbortController;
	/** The send that waits for the picture. */
	readonly press: Press | undefined;
	/** A send waited, and its box was not on the page as the picture was ready: a message isn't sent behind one's back. */
	readonly unsent: boolean;
	/** Set once the picture is ready or failed, until its box took it. */
	readonly outcome: Outcome | undefined;
};

const shots = new Map<string, Shot>();
/** How many cameras show for each box. */
const showing = new Map<string, number>();
const watchers = new Set<() => void>();

function set(box: string, shot: Shot | undefined): void {
	if (shot === undefined) shots.delete(box);
	else shots.set(box, shot);
	for (const changed of watchers) changed();
}

/** Calls `changed` after every change, until the function this answers is called. */
export function watchShots(changed: () => void): () => void {
	watchers.add(changed);
	return () => watchers.delete(changed);
}

/** The picture being made for the box `box`. */
export const shotOf = (box: string): Shot | undefined => shots.get(box);

/** A camera for `box` is on the page until the function this answers is called. */
export function show(box: string): () => void {
	showing.set(box, (showing.get(box) ?? 0) + 1);
	return () => {
		const left = (showing.get(box) ?? 1) - 1;
		if (left === 0) showing.delete(box);
		else showing.set(box, left);
	};
}

/** Starts a picture for `box`: `make` makes it, until its signal ends. Nothing while one is being made. */
export function shoot(box: string, make: (signal: AbortSignal) => Promise<Outcome>): void {
	if (shots.has(box)) return;
	const over = new AbortController();
	set(box, { over, press: undefined, unsent: false, outcome: undefined });
	void make(over.signal).then((outcome) => {
		const shot = shots.get(box);
		// Given up meanwhile.
		if (shot?.over !== over) return;
		if (showing.has(box)) set(box, { ...shot, outcome });
		else set(box, { ...shot, outcome, press: undefined, unsent: shot.press !== undefined });
	});
}

/** A send in `box` waits for its picture; none (`undefined`) does any more. */
export function holdPress(box: string, press: Press | undefined): void {
	const shot = shots.get(box);
	if (shot !== undefined && shot.press !== press) set(box, { ...shot, press });
}

/** The picture of `box` is in the message, told as failed, or given up: its sends go again. */
export function endShot(box: string): void {
	const shot = shots.get(box);
	if (shot === undefined) return;
	set(box, undefined);
	shot.over.abort();
}
