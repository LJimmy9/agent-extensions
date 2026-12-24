// The button in the row above a chat's message box, and on the new-chat screen one that starts a chat in a container.

import { Button, IconButton, Text, Tooltip } from "@earendil-works/elanor-react";
import {
	defineFacet,
	idOf,
	type SessionId,
	sessionOf,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	LayersIcon,
	thingPage,
	useAction,
	useLinks,
	useMakeIn,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ContainerKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { containerPlugin } from "./plugin.ts";
import styles from "./web.module.css";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, ContainerKind, {
		title: messages.message("container"),
		icon: LayersIcon,
		views: [],
		configuration: true,
	});
	composerPart(self, { slot: "below", part: containerPlugin.id("button"), component: ContainerButton });
});

/** Chats the new-chat screen just made, to go into a container as soon as they show. */
const starting = new Set<SessionId>();

function ContainerButton({ where }: ComposerButtonProps) {
	const mark = useRef<HTMLSpanElement>(null);
	const [row, setRow] = useState<Element | null>();
	// Pi has no slot in that row, which stands right before a chat's message box.
	useLayoutEffect(() => {
		const composer = mark.current?.closest("[data-composer-below]")?.parentElement?.querySelector("[data-composer]");
		if (composer?.parentElement?.matches("[data-main-foot]")) setRow(composer.previousElementSibling);
	}, []);
	if (where.session === undefined) return <StartButton place={where.workspace} />;
	return row ? createPortal(<ChatButton session={where.session} />, row) : <span hidden ref={mark} />;
}

function ChatButton({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const makeIn = useMakeIn();
	const { run, pending, error } = useAction();
	const agents = useThings(session, { kind: AgentKind });
	const containers = useThings(session, { kind: ContainerKind });
	const agentRow = agents.kind === "ready" ? agents.rows.at(-1) : undefined;
	const containerRow = containers.kind === "ready" ? containers.rows.find(({ from }) => from === null) : undefined;
	const agent = useThing(AgentKind, session, agentRow && idOf(AgentKind, agentRow), ["location", "main"]);
	const container = useThing(ContainerKind, session, containerRow && idOf(ContainerKind, containerRow), ["back"]);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const { location, main } = agent.kind === "ready" ? agent.held.data : { location: null, main: null };
	const inside = containerRow !== undefined && location?.machine === containerRow.thing;

	const press = () =>
		run(async (ctx) => {
			if (!configure || !main) return;
			const back = container.kind === "ready" ? container.held.data.back : null;
			if (inside) return configure.moveLocation({ conversation: main, location: back }, ctx);
			const input = location ? { back: location } : {};
			const { thing } = containerRow ?? (await makeIn(session, ContainerKind, { name: t("container"), input }, ctx));
			return configure.moveLocation(
				{ conversation: main, location: { machine: thing as MachineId, folder: "/work" } },
				ctx,
			);
		});
	const ready = configure !== undefined && main !== null && containers.kind === "ready";
	useEffect(() => {
		if (ready && starting.delete(session)) void press();
	});
	if (!ready) return null;
	const label = pending ? t("making") : t(inside ? "leave" : "enter");
	return (
		<span className={styles.place}>
			{pending && !containerRow && <Text>{label}</Text>}
			<ErrorLine text={error} />
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={label}
							aria-pressed={inside}
							className={styles.cube}
							disabled={pending}
							hierarchy={inside ? "secondary" : "tertiary"}
							onClick={press}
							semantic={inside ? "information" : "neutral"}
						/>
					}
				>
					<ContainerIcon />
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{label}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
		</span>
	);
}

function StartButton({ place }: { readonly place: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { run, pending, error } = useAction();
	const held = useWorkspace(place, []);
	const make = held.kind === "ready" ? held.held.can.make : undefined;
	const defaults = useNearestDefaults(place);
	const offered = useSessionModels(place, "new");
	if (!make || defaults.kind !== "ready" || offered.kind !== "ready") return null;
	const model = defaults.defaults?.model ?? firstOffered(offered.rows);
	const start = () =>
		run(async (ctx) => {
			const input = { model, nameFromFirstMessage: true };
			const { workspace } = await make.makeWorkspace({ kind: SessionWorkspace.name, name: t("chat"), input }, ctx);
			starting.add(sessionOf(workspace));
			links.open({ kind: "workspace", workspace });
		});
	return (
		<>
			<Button density="compact" disabled={pending} hierarchy="tertiary" onClick={start} title={t("enter")}>
				<ContainerIcon />
				{t("start")}
			</Button>
			<ErrorLine text={error} />
		</>
	);
}

/** Material Symbols' `deployed_code` (Apache-2.0), as Elanor draws it: its icons aren't host packages. */
function ContainerIcon() {
	return (
		<svg aria-hidden="true" fill="currentColor" height={20} viewBox="0 -960 960 960" width={20}>
			<path d="M444-189v-270L216-591v270l228 132Zm72 0 228-131v-270L516-459v270Zm-36-333 235-135-236-135-234 135 235 135ZM180-258q-17.1-9.88-26.55-26.06Q144-300.23 144-320v-320q0-19.77 9.45-35.94Q162.9-692.12 180-702l263-152q17-10 37-10t37 10l263 152q17.1 9.88 26.55 26.06Q816-659.77 816-640v320q0 19.77-9.45 35.94Q797.1-267.88 780-258L516-105q-17.13 10-36.07 10Q461-95 444-105L180-258Zm300-222Z" />
		</svg>
	);
}
