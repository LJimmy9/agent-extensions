// The fields whose focus raises an on-screen keyboard, and where the caret stands in one.

/** Input types that take no typing: their focus raises no keyboard. */
const NO_TYPING = new Set([
	"button",
	"checkbox",
	"color",
	"file",
	"hidden",
	"image",
	"radio",
	"range",
	"reset",
	"submit",
]);

/** Whether focusing `element` may raise the keyboard. A frame counts: a field inside it may have the focus. */
export function raisesKeyboard(element: Element | null): element is HTMLElement {
	if (element === null) return false;
	const { localName } = element;
	if (localName === "input") return !NO_TYPING.has((element as HTMLInputElement).type);
	return localName === "textarea" || localName === "iframe" || (element as HTMLElement).isContentEditable === true;
}

/** Whether typing goes into `element` itself, with a keyboard up: not into a frame, nor a field that only shows. */
export function takesTyping(element: Element | null): element is HTMLElement {
	return (
		raisesKeyboard(element) && element.localName !== "iframe" && !element.matches("[readonly], [inputmode='none']")
	);
}

/**
 * Remembers the caret of `field`. The returned function puts it back in the field, which has the focus; it does nothing
 * where the text changed meanwhile or something is selected now.
 */
export function caretOf(field: HTMLElement): () => void {
	const { localName } = field;
	if (localName === "input" || localName === "textarea") {
		const input = field as HTMLInputElement | HTMLTextAreaElement;
		const { selectionEnd: at, value } = input;
		// No caret to read: an email or number field.
		if (at === null) return () => {};
		return () => {
			if (input.value === value && input.selectionStart === input.selectionEnd) input.setSelectionRange(at, at);
		};
	}
	const selection = document.getSelection();
	const at = selection?.focusNode ?? null;
	if (selection === null || at === null || !field.contains(at)) return () => {};
	// The way down to the caret's node, not the node: an editor may draw its text anew while the page is away.
	const way: number[] = [];
	for (let node: Node = at; node !== field; node = node.parentNode!)
		way.unshift([...node.parentNode!.childNodes].indexOf(node as ChildNode));
	const { focusOffset } = selection;
	const text = field.textContent;
	const nearby = at.textContent;
	return () => {
		const now = document.getSelection();
		if (now?.isCollapsed !== true || field.textContent !== text) return;
		let node: Node | undefined = field;
		for (const step of way) node = node?.childNodes[step];
		if (node?.textContent === nearby) now.collapse(node, focusOffset);
	};
}

/**
 * Forgets the page's selection inside `field`, which has no focus now. Pi's message box keeps its own note of the caret,
 * where an added file goes. It follows the page's selection, which jumps to the text's start as the box is drawn anew.
 */
export function unselect(field: HTMLElement): void {
	if (!field.isContentEditable) return;
	const selection = document.getSelection();
	if (field.contains(selection?.focusNode ?? null)) selection?.removeAllRanges();
}
