// The composer the page had, with a look at each message on its way out: `/clear` alone clears the conversation instead
// of reaching the agent. Everything else passes through as it is. It also answers Clear context in the command menu,
// and says above the field why that one was refused (a refused send comes back with its reason by itself).
// Should our part throw, the composer the page had shows alone (`guard.tsx`).

import { type Command, RestartAltIcon, useCommand, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useState } from "react";
import { clearAsked } from "./clear-command.ts";
import { Guard } from "./guard.tsx";
import { messages } from "./messages.ts";
import { clearPlugin } from "./plugin.ts";
import { useClear } from "./use-clear.ts";

/** Clear context: the conversation around the focus. */
export const ClearCommand: Command = {
	id: clearPlugin.id("clear"),
	title: messages.message("command"),
	icon: RestartAltIcon,
};

/** Marks a composer made here, also by an earlier generation of this plugin (a reload has both for a moment). */
const CLEARING = Symbol.for("jl.clear.composer");

/** Whether `component` is a composer of `clearingComposer`. */
export function isClearing(component: object): boolean {
	return CLEARING in component;
}

/** The composer `Inner` that runs `/clear` itself. */
export function clearingComposer(Inner: ComponentType<ComposerProps>): ComponentType<ComposerProps> {
	const Clearing = (props: ComposerProps) => (
		<Guard fallback={<Inner {...props} send={withoutClear(props)} />} what="the message box">
			<ClearingComposer Inner={Inner} {...props} />
		</Guard>
	);
	return Object.assign(Clearing, { [CLEARING]: true });
}

/** The send while our part is broken, using nothing that may have broken it: `/clear` comes back, all else goes. */
function withoutClear({ send, where }: ComposerProps): ComposerProps["send"] {
	return async (parts, how, context, handOver) => {
		if (where.session !== undefined && clearAsked(parts))
			throw new Error("/clear doesn't work right now. Load the page again.");
		return send(parts, how, context, handOver);
	};
}

function ClearingComposer({ Inner, ...props }: ComposerProps & { readonly Inner: ComponentType<ComposerProps> }) {
	const { t } = useMessages(messages);
	const clearing = useClear(props.where);
	const [refused, setRefused] = useState<string>();
	const clear = clearing.kind === "may" ? clearing.clear : undefined;
	useCommand(
		ClearCommand,
		clear === undefined
			? undefined
			: () =>
					void clear().then((result) => {
						setRefused(result.kind === "failed" ? result.error : undefined);
					}),
	);
	const send: ComposerProps["send"] = async (parts, how, context, handOver) => {
		if (!clearAsked(parts)) return props.send(parts, how, context, handOver);
		// A new session has nothing to clear: the words go, no session is made.
		if (props.where.session === undefined) return;
		// Without Configure the text goes to the agent as typed, as `/compact` does.
		if (clearing.kind === "none") return props.send(parts, how, context, handOver);
		if (clearing.kind === "unknown") throw new Error(t("notReady"));
		const result = await clearing.clear();
		// Refused: the composer puts the text back with the refusal's words.
		if (result.kind === "failed") throw new Error(result.error);
	};
	const notice = refused === undefined ? props.notice : { text: refused, onClose: () => setRefused(undefined) };
	return <Inner {...props} notice={notice} send={send} />;
}
