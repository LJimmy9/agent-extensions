// The rows under the answers of a transcript, found on the page (`useFeet`): Pi's `AnswerFoot` can be redrawn by one
// plugin only, and another plugin may do so. So the counts go into the row's own actions, in an element added there,
// whoever draws around it. An answer is told by its time, as its `<time>` has it.

import { useEffect, useState } from "react";

/** One answer's row: where the counts go, and the answer's time (ISO). */
export type Foot = { readonly host: HTMLElement; readonly time: string; readonly key: number };

const FOOT = "[data-transcript-answer-foot]";
const HOST = "data-turn-review-counts";
let made = 0;
const keys = new WeakMap<Element, number>();

/** The answers' rows in `scope`, followed as the transcript draws them. */
export function useFeet(scope: Element | null): readonly Foot[] {
	const [feet, setFeet] = useState<readonly Foot[]>([]);
	useEffect(() => {
		if (scope === null) return;
		let frame = 0;
		const read = () => {
			frame = 0;
			setFeet((before) => {
				const now = Array.from(scope.querySelectorAll(FOOT)).flatMap((foot) => footOf(foot) ?? []);
				const same =
					now.length === before.length &&
					now.every((foot, at) => foot.host === before[at]?.host && foot.time === before[at]?.time);
				return same ? before : now;
			});
		};
		const observer = new MutationObserver(() => {
			if (frame === 0) frame = requestAnimationFrame(read);
		});
		observer.observe(scope, { childList: true, subtree: true });
		read();
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			setFeet([]);
			for (const host of scope.querySelectorAll(`[${HOST}]`)) host.remove();
		};
	}, [scope]);
	return feet;
}

function footOf(foot: Element): Foot | undefined {
	const time = foot.querySelector("time")?.dateTime;
	const actions = foot.firstElementChild;
	if (time === undefined || actions === null) return undefined;
	let host = actions.querySelector<HTMLElement>(`:scope > [${HOST}]`);
	if (host === null) {
		host = document.createElement("span");
		host.setAttribute(HOST, "");
		actions.append(host);
	}
	const key = keys.get(host) ?? ++made;
	keys.set(host, key);
	return { host, time, key };
}
