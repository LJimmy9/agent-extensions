// `/clear` in the composer's `/` list, below `/compact`: offered at the start of a message to a reader who may clear
// the composer's conversation. A pick writes `/clear ` into the message box; sending it clears.
//
// The list orders its groups by plugin name, which would put this one first, where Enter picks. It keeps the order it
// showed, though: a group arriving late joins below the others. So for each query this source first says it is still
// looking, and offers its item a render later, once the list shows what the others found.

import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useComponent, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Composer, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { CLEAR_COMMAND } from "./clear-command.ts";
import { isClearing } from "./clearing-composer.tsx";
import { Guard } from "./guard.tsx";
import { messages } from "./messages.ts";
import { useClear } from "./use-clear.ts";

/** `/clear` when the query matches it and the reader may clear here; else nothing, also where this throws. */
export function ClearSource(props: TextSourceProps) {
	return (
		<Guard fallback={<NothingFound {...props} />} what="the / list">
			<Offer {...props} />
		</Guard>
	);
}

/** A hold reading no member: only whether it is there. */
const NO_READ = [] as const;

function Offer({ query, where, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const { session, conversation } = where;
	const clearing = useClear(where);
	// What `/compact` waits for before it is offered.
	const params =
		session === undefined || conversation === undefined
			? undefined
			: { session, conversation: conversation as ConversationKey };
	const compact = useHeld(AgentConversation, params, NO_READ);
	const known = clearing.kind !== "unknown" && (params === undefined || compact.kind !== "loading");
	// Another plugin's composer in place of ours would send the words: not offered then.
	const composer = useComponent(Composer);
	const offered = clearing.kind === "may" && composer !== undefined && isClearing(composer);
	const hint = t("hint");
	const [looked, setLooked] = useState<string>();
	const late = looked === query;
	useEffect(() => {
		const score = rankLabel(query, CLEAR_COMMAND);
		if (known && !(offered && score > 0)) report({ query, items: [], done: true });
		else if (!known || !late) {
			report({ query, items: [], done: false });
			if (known) setLooked(query);
		} else {
			const item = { key: CLEAR_COMMAND, label: CLEAR_COMMAND, hint, score, insert: `/${CLEAR_COMMAND} ` };
			report({ query, items: [item], done: true });
		}
	}, [query, report, known, offered, late, hint]);
	return null;
}

/** Nothing for any query. */
function NothingFound({ query, report }: TextSourceProps) {
	useEffect(() => report({ query, items: [], done: true }), [query, report]);
	return null;
}
