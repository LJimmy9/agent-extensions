// Hands the keyboard to a part of the page. Around that moment the page may still be giving it elsewhere, as when a tab
// closes or a view changes, and in Safari one try can come too early: so it is tried again each frame until it stays.

/** No longer than this: whatever has the keyboard then keeps it. */
const TRY_MS = 1000;
/** So many frames in a row it has to be there. */
const STAYS = 5;
const FIELD = "input, textarea, [contenteditable]";
const MODIFIERS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

export type Taker = {
	readonly focus: () => void;
	readonly has: () => boolean;
	/** Whether it can take the keyboard yet; waited for at most `waitMs`. */
	readonly ready?: () => boolean;
	readonly waitMs?: number;
};

/** The one under way: the last one asked for counts. */
let current: AbortController | undefined;

/** Gives `taker` the keyboard, unless the person goes elsewhere meanwhile. Answers how to give up. */
export function handOver(taker: Taker): () => void {
	current?.abort();
	const stop = new AbortController();
	current = stop;
	const { signal } = stop;
	const goes = (event: Event) => {
		if (event instanceof KeyboardEvent) {
			if (MODIFIERS.has(event.key)) return;
			// Plain typing that reaches no field is no way of going elsewhere: it is what the keyboard is handed over for.
			const command = event.ctrlKey || event.metaKey || event.altKey;
			if (!command && document.activeElement?.matches(FIELD) !== true) return;
		}
		stop.abort();
	};
	for (const name of ["keydown", "pointerdown"]) window.addEventListener(name, goes, { capture: true, signal });
	void attempt(taker, signal).finally(() => stop.abort());
	return () => stop.abort();
}

async function attempt({ focus, has, ready = () => true, waitMs = 0 }: Taker, signal: AbortSignal): Promise<void> {
	for (const until = performance.now() + waitMs; !ready(); await nextFrame())
		if (signal.aborted || performance.now() > until) return;
	const until = performance.now() + TRY_MS;
	for (let stayed = 0; stayed < STAYS && !signal.aborted && performance.now() < until; await nextFrame()) {
		stayed = has() ? stayed + 1 : 0;
		if (stayed === 0) focus();
	}
}

export const nextFrame = () => new Promise(requestAnimationFrame);
