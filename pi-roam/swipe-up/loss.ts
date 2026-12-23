// A call whose answer the connection took with it. Whether Pi did what was asked isn't known then, which is no refusal.

import { isChordError } from "@earendil-works/pi-roam/v1";

/** What is learned of a call's answer: whether the connection took it. */
export type Answer = { lost: boolean };

/** `call`, its failure passed on; `answer` says first where the connection failed, not Pi. */
export async function noticingLoss<T>(call: Promise<T>, answer: Answer): Promise<T> {
	try {
		return await call;
	} catch (error) {
		if (isLoss(error)) answer.lost = true;
		throw error;
	}
}

/** Whether `error` says that the connection failed: Chord's own `unavailable`, without a reason of the server's. */
export function isLoss(error: unknown): boolean {
	return isChordError(error) && error.code === "unavailable" && error.reason === undefined;
}
