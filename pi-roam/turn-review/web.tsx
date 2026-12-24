// The page facet: a part of every composer (`controls`, drawing nothing beside Send) that puts each turn's counts into
// the row under its answer, in the transcript its composer stands with, and opens the review card over that composer.

import { Button, Composer } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { DescriptionIcon, TerminalIcon, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { commentText } from "./comment.ts";
import { Commenting } from "./comment-box.tsx";
import { useFeet } from "./feet.ts";
import { messages } from "./messages.ts";
import { type Turn, TurnReview } from "./own.ts";
import { turnReviewPlugin } from "./plugin.ts";
import { Previewing } from "./preview.tsx";
import { ReviewCard, type Tab } from "./review-card.tsx";
import styles from "./turn-review.module.css";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: turnReviewPlugin.id("review"), component: TurnReviews });
	self.contribute(Translations, messages.translations);
});

const TURNS = ["turns"] as const;

/** The card that is open: whose, its tab, and how often its first failed call was asked for. */
type Opened = { readonly of: string; readonly entry: number; readonly tab: Tab; readonly found: number };

function TurnReviews({ where }: ComposerButtonProps) {
	const { session, conversation } = where;
	const [scope, setScope] = useState<Element | null>(null);
	const mark = useCallback((element: HTMLSpanElement | null) => {
		setScope(element?.closest("[data-attach-drop]") ?? null);
	}, []);
	const here = session !== undefined && conversation !== undefined;
	const hold = useHeld(TurnReview, here ? { session, conversation } : undefined, TURNS);
	const feet = useFeet(here ? scope : null);
	const [open, setOpen] = useState<Opened>();
	const held = hold.kind === "ready" ? hold.held : undefined;
	const reads = held?.can.read;
	const turns = held?.data.turns ?? [];
	const byTime = new Map(turns.map((turn) => [new Date(turn.at).toISOString(), turn]));
	const of = `${session} ${conversation}`;
	const shown = open?.of === of ? turns.find((turn) => turn.entry === open.entry) : undefined;
	const draft = Composer.useActions();
	const add = (reference: string, words: string) => {
		const blank = draft.getValue().every((part) => typeof part === "string" && part.trim() === "");
		return draft.insert(commentText(reference, words, blank), { at: "end" });
	};
	const press = (turn: Turn, tab: Tab, find: boolean) => {
		const { found = 0 } = open ?? {};
		const again = shown?.entry === turn.entry && open?.tab === tab && (!find || found > 0);
		setOpen(again ? undefined : { of, entry: turn.entry, tab, found: find ? found + 1 : 0 });
	};
	return (
		<>
			<span hidden ref={mark} />
			{feet.map((foot) => {
				const turn = byTime.get(foot.time);
				if (turn === undefined) return null;
				const of = shown?.entry === turn.entry ? open : undefined;
				return createPortal(
					<Counts onOpen={(tab, find = false) => press(turn, tab, find)} open={of} turn={turn} />,
					foot.host,
					foot.key,
				);
			})}
			{reads !== undefined && scope !== null && shown !== undefined && open !== undefined
				? createPortal(
						<Commenting.Provider key={shown.entry} value={{ turn: `${of} ${shown.entry}`, add }}>
							<Previewing.Provider value={session}>
								<ReviewCard
									found={open.found}
									held={reads}
									onClose={() => setOpen(undefined)}
									onTab={(tab) => setOpen({ ...open, tab })}
									scope={scope}
									tab={open.tab}
									turn={shown}
								/>
							</Previewing.Provider>
						</Commenting.Provider>,
						scope,
					)
				: null}
		</>
	);
}

/** A turn's counts, a button each: lines changed, tools called, and failed. Nothing for what there is none of. */
function Counts(props: {
	readonly turn: Turn;
	readonly open: Opened | undefined;
	/** `find`: at the first call that failed. */
	readonly onOpen: (tab: Tab, find?: boolean) => void;
}) {
	const { t } = useMessages(messages);
	const { turn, open, onOpen } = props;
	const { calls, failed, added, removed } = turn;
	const files = turn.files ?? 0;
	return (
		<>
			{files === 0 ? null : (
				<Button
					aria-expanded={open?.tab === "files"}
					aria-label={t("reviewFiles", files, added, removed)}
					className={styles.count}
					density="compact"
					hierarchy="tertiary"
					iconStart={<DescriptionIcon />}
					onClick={() => onOpen("files")}
				>
					{added + removed === 0 ? <span>{files}</span> : <Lines added={added} removed={removed} />}
				</Button>
			)}
			{calls === 0 ? null : (
				<Button
					aria-expanded={open?.tab === "calls"}
					aria-label={t("reviewCalls", calls)}
					className={styles.count}
					density="compact"
					hierarchy="tertiary"
					iconStart={<TerminalIcon />}
					onClick={() => onOpen("calls")}
				>
					<span>{calls}</span>
				</Button>
			)}
			{failed === 0 ? null : (
				<Button
					aria-expanded={open?.tab === "calls" && open.found > 0}
					aria-label={t("showFailed", failed)}
					className={styles.count}
					density="compact"
					hierarchy="tertiary"
					onClick={() => onOpen("calls", true)}
				>
					<span className={styles.removed}>{t("failedCount", failed)}</span>
				</Button>
			)}
		</>
	);
}

/** Lines added and removed. */
export function Lines({ added, removed }: { readonly added: number; readonly removed: number }) {
	return (
		<span className={styles.lines}>
			{added === 0 ? null : <span className={styles.added}>+{added}</span>}
			{removed === 0 ? null : <span className={styles.removed}>−{removed}</span>}
		</span>
	);
}
