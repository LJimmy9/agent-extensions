// The commands' handlers where a session is drawn. It also holds the session's `Neovim`, so that the pane, once opened,
// has it at once.

import { useCommand, useHeld } from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useSyncExternalStore } from "react";
import { EditInNeovim, OpenNeovim } from "./commands.ts";
import { Neovim } from "./own.ts";
import { useSessionWhere } from "./session-location.ts";
import { fileOfTab, sessionOf } from "./sessions.ts";

const NO_READ = [] as const;

export function NeovimCommands({ session, open }: SideCommandsProps<undefined>) {
	useHeld(Neovim, { session }, NO_READ);
	const where = useSessionWhere(session);
	const parts = sessionOf(session);
	const tab = useSyncExternalStore(parts.subscribe, parts.file, parts.file);
	const file = tab === undefined ? undefined : fileOfTab(tab);
	// Neovim runs where the session works: a file of another machine isn't there.
	const editable = where.kind === "somewhere" && file?.machine === where.location.machine;
	const show = (path?: string) => {
		open();
		parts.want(path);
	};
	useCommand(OpenNeovim, () => show());
	useCommand(EditInNeovim, editable ? () => show(file?.path) : undefined);
	return null;
}
