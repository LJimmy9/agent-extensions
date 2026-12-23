// What follows once the card's quote and message are in the composer, and which keys ask for it.

/**
 * What the card does with the quote and the message: adds them to the composer only, or sends all the composer holds
 * then, steering a working agent (taken at its next step) or queued (kept until its run ended; to an agent that is not
 * working both start a run at once).
 */
export type Then = "add" | "steer" | "queue";

/** What a key or a click on Add to chat asks: Cmd (Ctrl) sends, steering; Option (Alt) queues; else only adds. */
export function thenOf(event: {
	readonly metaKey: boolean;
	readonly ctrlKey: boolean;
	readonly altKey: boolean;
}): Then {
	if (event.metaKey || event.ctrlKey) return "steer";
	return event.altKey ? "queue" : "add";
}
