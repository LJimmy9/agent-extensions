/** Whether the page is worked by touch, as Pi's own message box asks it: there Return adds a line. */
export function touch(): boolean {
	return matchMedia("(pointer: coarse)").matches;
}
