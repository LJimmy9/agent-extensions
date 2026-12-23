// The message box a camera belongs to, as the page shows it, and whether it takes files. Pi doesn't tell a plugin, so it
// is read from the page's mark: the box's own Attach button (`data-composer-attach`).

/** How long a box that just showed has to say that it takes files, in milliseconds. */
const READY = 10_000;

/** The message box beside the camera's place `place`. */
export function boxOf(place: Element): Element | null {
	const around = place.closest("[data-main-foot]") ?? place.parentElement;
	return around?.querySelector("[data-composer]") ?? null;
}

const takes = (place: Element) => boxOf(place)?.querySelector("[data-composer-attach]") != null;

/** Whether the box takes files, at the latest after `READY`; `undefined` once it left the page. */
export async function takesFiles(place: Element): Promise<boolean | undefined> {
	for (const until = performance.now() + READY; ; ) {
		if (!place.isConnected) return undefined;
		if (takes(place)) return true;
		if (performance.now() > until) return false;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}
