// A part of every message box that draws nothing: through it the pane reaches the box ("chat", "leave") and the
// session's tabs, which only what stands in the session's area can read.

import { Composer } from "@earendil-works/elanor-react";
import { useHost } from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useRef } from "react";
import { pendingOf } from "./pending.ts";
import { sessionOf } from "./sessions.ts";

export function ComposerLink({ where, focus }: ComposerButtonProps) {
	const { session: id, conversation } = where;
	const session = id === undefined ? undefined : sessionOf(id);
	const host = useHost();
	const draft = Composer.useActions();
	const tabs = useSessionTabs();
	const mark = useRef<HTMLSpanElement>(null);
	const now = useRef({ draft, focus });
	useLayoutEffect(() => {
		now.current = { draft, focus };
	});
	useEffect(() => {
		const append = (text: string) => {
			const { draft } = now.current;
			draft.insert(`${isBlank(draft.getValue()) ? "" : "\n\n"}${text}`, { at: "end" });
		};
		return session?.addBox({
			conversation,
			append,
			focus: () => now.current.focus(),
			element: () => mark.current,
		});
	}, [session, conversation]);
	useEffect(() => {
		if (id === undefined || conversation === undefined) return;
		const pending = pendingOf(host, id, conversation);
		let frame = 0;
		// A frame later: the box around this part has its draft by then.
		const take = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				const text = pending.read();
				const box = sessionOf(id).box(conversation);
				if (text === "" || box === undefined) return;
				pending.remove();
				box.append(text);
			});
		};
		take();
		// Storage may answer after the page knows its person.
		const stop = pending.subscribe(take);
		return () => {
			stop();
			cancelAnimationFrame(frame);
		};
	}, [host, id, conversation]);
	useEffect(() => session?.setTabs(tabs), [session, tabs]);
	return <span hidden ref={mark} />;
}

/** Only white space, no chip: the draft is as good as empty. */
function isBlank(value: readonly unknown[]): boolean {
	return value.every((segment) => typeof segment === "string" && segment.trim() === "");
}
