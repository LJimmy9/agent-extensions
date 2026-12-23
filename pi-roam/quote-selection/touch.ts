/** Whether the page is worked by touch, as Pi's own message box asks it: there Return adds a line. */
export function touch(): boolean {
	return matchMedia("(pointer: coarse)").matches;
}

/**
 * Whether the card stands where a finger needs it, clear of the keyboard: on a page worked by touch, and for words a
 * `finger` selected on any other, as a phone may tell of a finer pointer than the finger in use.
 */
export function workedByFinger(finger: boolean): boolean {
	return finger || touch();
}
