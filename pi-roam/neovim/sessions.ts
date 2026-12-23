// What a session's parts on this page know of each other, by session: its Neovim pane, its tabs, its message box, and the
// file its File pane showed last. The parts stand far apart in the page (the pane, the composer's part, the commands),
// so they meet here.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { Editor } from "./editor.ts";

export type MessageBox = {
	/** Whose messages it writes: the chat's, or a subagent's. */
	readonly conversation: ConversationKey | undefined;
	/** Adds `text` at the draft's end, after a blank line. */
	readonly append: (text: string) => void;
	readonly focus: () => void;
	readonly element: () => Element | null;
};

export class Session {
	#editor: Editor | undefined;
	#tabs: SessionTabs | undefined;
	#shownFile: string | undefined;
	readonly #boxes = new Set<MessageBox>();
	readonly #listeners = new Set<() => void>();
	/** Asked for before the pane was there. */
	#wants: { readonly focus: boolean; readonly path?: string } | undefined;

	readonly subscribe = (changed: () => void): (() => void) => {
		this.#listeners.add(changed);
		return () => this.#listeners.delete(changed);
	};

	readonly editor = (): Editor | undefined => this.#editor;
	readonly unsaved = (): boolean => (this.#editor?.view().unsaved ?? 0) > 0;
	readonly tabs = (): SessionTabs | undefined => this.#tabs;

	/** The tab of the file to edit: the one shown, else the one shown last. */
	readonly file = (): string | undefined => {
		const files = this.#tabs?.views.filter((view) => isFile(view.pane)) ?? [];
		return (files.find((view) => view.pane === this.#shownFile) ?? files.at(-1))?.pane;
	};

	setEditor(editor: Editor): () => void {
		this.#editor = editor;
		const { focus = false, path } = this.#wants ?? {};
		this.#wants = undefined;
		if (path !== undefined) editor.edit(path);
		if (focus) editor.focus();
		const stop = editor.subscribe(() => this.#changed());
		this.#changed();
		return () => {
			stop();
			if (this.#editor === editor) this.#editor = undefined;
			this.#changed();
		};
	}

	setTabs(tabs: SessionTabs | undefined): void {
		this.#tabs = tabs;
		if (tabs !== undefined && isFile(tabs.shown)) this.#shownFile = tabs.shown;
		this.#changed();
	}

	addBox(box: MessageBox): () => void {
		this.#boxes.add(box);
		return () => this.#boxes.delete(box);
	}

	/** The message box of `conversation`, while the page has it. */
	box(conversation: ConversationKey): MessageBox | undefined {
		return [...this.#boxes].find((box) => box.conversation === conversation && box.element()?.isConnected === true);
	}

	/** Gives the pane, which is there or about to be, the keyboard, and the file at `path`. */
	want(path?: string): void {
		if (this.#editor === undefined) this.#wants = path === undefined ? { focus: true } : { focus: true, path };
		else {
			if (path !== undefined) this.#editor.edit(path);
			this.#editor.focus();
		}
	}

	#changed(): void {
		for (const listener of this.#listeners) listener();
	}
}

const sessions = new Map<SessionId, Session>();

export function sessionOf(id: SessionId): Session {
	let session = sessions.get(id);
	if (session === undefined) {
		session = new Session();
		sessions.set(id, session);
	}
	return session;
}

/** A File pane's tab: its name holds the machine and the path. */
const FILE = /^side:pi\.files\.file\/([^/]+)\/(.+)$/;

function isFile(pane: string): boolean {
	return FILE.test(pane);
}

/** The machine and the full path a File pane's tab shows; undefined for a name that says neither. */
export function fileOfTab(pane: string): { readonly machine: string; readonly path: string } | undefined {
	const [, machine, path] = FILE.exec(pane) ?? [];
	if (machine === undefined || path === undefined) return undefined;
	try {
		return { machine: decodeURIComponent(machine), path: `/${path.split("/").map(decodeURIComponent).join("/")}` };
	} catch {
		return undefined;
	}
}
