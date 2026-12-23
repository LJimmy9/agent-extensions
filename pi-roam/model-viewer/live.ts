// The models on show inside lists. A browser keeps only so many graphics contexts and drops the oldest beyond, so these
// open one after the other, and past `LIVE` the one longest untouched is put away.

const LIVE = 6;

/** Each model's way to be put away, the longest untouched first. */
const live = new Set<() => void>();
let last: Promise<unknown> = Promise.resolve();

/** Runs `open` once those asked before it are through. */
export function inTurn<T>(open: () => Promise<T>): Promise<T> {
	const turn = last.then(open);
	last = turn.catch(() => {});
	return turn;
}

/** Counts a model as on show, or as just touched; `putAway` is called when it has to make room. */
export function keepLive(putAway: () => void): void {
	live.delete(putAway);
	live.add(putAway);
	for (const oldest of live) {
		if (live.size <= LIVE) return;
		live.delete(oldest);
		oldest();
	}
}

export function leaveLive(putAway: () => void): void {
	live.delete(putAway);
}
