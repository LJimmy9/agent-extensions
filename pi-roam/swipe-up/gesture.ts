// One finger's swipe up: when a touch becomes the swipe, and whether its release opens. The numbers and the two rules
// (`direction`, `opens`) are plain functions; `trackSwipeUp` follows the touches.
//
// A touch is the page's until it has gone `TAKE` px up, and nothing is cancelled before: a tap whose thumb wobbles stays
// a tap (Chrome lets one move 15 px). The first `DECIDE` px say where it is going: anything but up gives the touch up
// for good, so the coding app's own swipe (a drag within 35° of sideways) and this one never both take a touch. A finger
// that rested first is a long press's (a selection, a menu), not a swipe's.

/** Movement (px) before the direction is read. */
const DECIDE = 6;
/** Movement (px) before the touch is the swipe's: past a tap's own slop. */
const TAKE = 16;
/** Steepest lean (degrees from straight up) that still starts the swipe. */
const MAX_ANGLE = 35;
/** A finger resting this long (ms) before it moves is a long press. */
const REST = 400;
/** How far up (px, from where the finger went down) a release opens. */
const OPEN = 56;
/** px/ms: a release faster than this counts as a flick, up or back down. */
const FLICK = 0.3;
/** How far up (px) a flick goes at least. */
const FLICK_MIN = 28;
/** The release's speed is measured over this window (ms). */
const WINDOW = 100;

/** What `dx`, `up` (px since the finger went down) say: too short to tell, going up, or somewhere else. */
export function direction(dx: number, up: number): "unknown" | "up" | "other" {
	if (Math.hypot(dx, up) < DECIDE) return "unknown";
	return up > 0 && Math.abs(dx) <= up * Math.tan((MAX_ANGLE * Math.PI) / 180) ? "up" : "other";
}

/** Whether a release at `dx`, `up` (px), going up at `speed` (px/ms, negative: back down) opens. */
export function opens(dx: number, up: number, speed: number): boolean {
	if (Math.abs(dx) > up || speed < -FLICK) return false;
	return up >= OPEN || (up >= FLICK_MIN && speed > FLICK);
}

/** What the swipe's owner does. `C`: what it keeps of a touch. */
export type SwipeUp<C> = {
	/** Whether a touch going down on `target` may become the swipe, and what to keep of it; `undefined`: not. */
	begin(target: Element, touch: Touch): C | undefined;
	/** The touch is about to be the swipe's; `false` leaves it to the page. */
	take(context: C): boolean;
	/** The finger is at `y`. */
	move(context: C, y: number): void;
	/** Over: `opened`, or let go too early, or taken away (a second finger, the system, the page hidden). */
	end(context: C, opened: boolean): void;
};

type Follow<C> = {
	readonly id: number;
	readonly x: number;
	readonly y: number;
	readonly at: number;
	readonly context: C;
	stage: "still" | "rising" | "taken";
	samples: { readonly y: number; readonly t: number }[];
};

/** Follows touches for `swipe` until the returned function is called. */
export function trackSwipeUp<C>(swipe: SwipeUp<C>): () => void {
	let current: Follow<C> | undefined;

	const drop = () => {
		const dropped = current;
		current = undefined;
		if (dropped?.stage === "taken") swipe.end(dropped.context, false);
	};
	const start = (event: TouchEvent) => {
		// Also a touch whose end never came (its element left the page under the finger).
		drop();
		const touch = event.changedTouches[0];
		if (event.touches.length !== 1 || touch === undefined || !(event.target instanceof Element)) return;
		const context = swipe.begin(event.target, touch);
		if (context === undefined) return;
		const { identifier: id, clientX: x, clientY: y } = touch;
		current = { id, x, y, at: event.timeStamp, context, stage: "still", samples: [{ y, t: event.timeStamp }] };
	};
	const move = (event: TouchEvent) => {
		const touch = touchOf(event, current?.id);
		if (current === undefined || touch === undefined) return;
		// Another gesture's (the rail's swipe) already.
		if (current.stage !== "taken" && event.defaultPrevented) return drop();
		const dx = touch.clientX - current.x;
		const up = current.y - touch.clientY;
		current.samples.push({ y: touch.clientY, t: event.timeStamp });
		while (current.samples.length > 2 && event.timeStamp - current.samples[0]!.t > WINDOW) current.samples.shift();
		if (current.stage !== "taken") {
			const going = direction(dx, up);
			if (going === "unknown") return;
			if (going === "other" || (current.stage === "still" && event.timeStamp - current.at > REST)) return drop();
			current.stage = "rising";
			if (Math.hypot(dx, up) < TAKE) return;
			if (!swipe.take(current.context)) return drop();
			current.stage = "taken";
		}
		if (event.cancelable) event.preventDefault();
		event.stopPropagation();
		swipe.move(current.context, touch.clientY);
	};
	const end = (event: TouchEvent) => {
		const touch = touchOf(event, current?.id);
		if (current === undefined || touch === undefined) return;
		if (current.stage !== "taken" || event.type === "touchcancel") return drop();
		const { x, y, samples, context } = current;
		current = undefined;
		// No click follows a swipe that began on a button.
		if (event.cancelable) event.preventDefault();
		const recent = samples.filter((sample) => event.timeStamp - sample.t <= WINDOW);
		const first = recent[0];
		const last = recent.at(-1);
		const speed = first && last && last.t > first.t ? (first.y - last.y) / (last.t - first.t) : 0;
		swipe.end(context, opens(touch.clientX - x, y - touch.clientY, speed));
	};
	const hidden = () => {
		if (document.visibilityState === "hidden") drop();
	};

	const passive = { capture: true, passive: true };
	const blocking = { capture: true, passive: false };
	window.addEventListener("touchstart", start, passive);
	window.addEventListener("touchmove", move, blocking);
	window.addEventListener("touchend", end, blocking);
	window.addEventListener("touchcancel", end, passive);
	document.addEventListener("visibilitychange", hidden);
	return () => {
		window.removeEventListener("touchstart", start, passive);
		window.removeEventListener("touchmove", move, blocking);
		window.removeEventListener("touchend", end, blocking);
		window.removeEventListener("touchcancel", end, passive);
		document.removeEventListener("visibilitychange", hidden);
		drop();
	};
}

/** The touch `id` among those `event` tells of. */
function touchOf(event: TouchEvent, id: number | undefined): Touch | undefined {
	return [...event.changedTouches].find((touch) => touch.identifier === id);
}
