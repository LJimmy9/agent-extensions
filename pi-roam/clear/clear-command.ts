// `/clear` as a message: the whole said text is the command, spaces around it aside, in any
// capitals (a phone may start it with one). Anything beside it (a word, a mention, a file) makes it an ordinary message.

import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";

/** The command's name, after the `/`. */
export const CLEAR_COMMAND = "clear";

/** Whether `parts` ask for a clear (see the file's head). */
export function clearAsked(parts: readonly SendPart[]): boolean {
	return (
		parts.every((part) => typeof part === "string") && parts.join("").trim().toLowerCase() === `/${CLEAR_COMMAND}`
	);
}
