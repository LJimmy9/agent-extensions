// The keys an on-screen keyboard lacks and Neovim lives by, in one row at the pane's foot, right above that keyboard. A
// press never takes the focus, or the keyboard would close.

import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent, useRef } from "react";
import { messages } from "./messages.ts";
import styles from "./pane.module.css";

type RowKey = {
	readonly keys: string;
	readonly shows: string;
	readonly label?: "space" | "left" | "up" | "down" | "right";
};

const BEFORE: readonly RowKey[] = [{ keys: "<Esc>", shows: "esc" }];
const AFTER: readonly RowKey[] = [
	{ keys: "<Tab>", shows: "tab" },
	{ keys: "<Space>", shows: "␣", label: "space" },
	{ keys: ":", shows: ":" },
	{ keys: "/", shows: "/" },
	{ keys: "-", shows: "-" },
	{ keys: "<Left>", shows: "←", label: "left" },
	{ keys: "<Down>", shows: "↓", label: "down" },
	{ keys: "<Up>", shows: "↑", label: "up" },
	{ keys: "<Right>", shows: "→", label: "right" },
];

/** A held arrow goes on after this long, this often. */
const HOLD_MS = 350;
const REPEAT_MS = 60;

export function KeyRow(props: {
	readonly ctrl: boolean;
	readonly onCtrl: (held: boolean) => void;
	readonly onKeys: (keys: string) => void;
}) {
	const { t } = useMessages(messages);
	const { ctrl, onCtrl, onKeys } = props;
	const repeat = useRef<ReturnType<typeof setTimeout>>(undefined);
	const release = () => clearTimeout(repeat.current);
	const hold = (keys: string) => {
		release();
		const again = () => {
			onKeys(keys);
			repeat.current = setTimeout(again, REPEAT_MS);
		};
		repeat.current = setTimeout(again, HOLD_MS);
	};
	const key = ({ keys, shows, label }: RowKey) => (
		<Button
			aria-label={label === undefined ? undefined : t(label)}
			className={styles.key}
			data-neovim-key={keys}
			data-word={isWord(shows) ? "" : undefined}
			density="compact"
			hierarchy="tertiary"
			key={keys}
			onClick={() => onKeys(keys)}
			onPointerCancel={release}
			onPointerDown={(event) => {
				keepFocus(event);
				if (shows.length === 1 && label !== undefined && label !== "space") hold(keys);
			}}
			onPointerLeave={release}
			onPointerUp={release}
			tabIndex={-1}
		>
			<span className={label === "space" ? styles.space : undefined}>{shows}</span>
		</Button>
	);
	return (
		<div aria-label={t("keys")} className={styles.keys} data-neovim-keys="" role="toolbar">
			{BEFORE.map(key)}
			<Button
				aria-pressed={ctrl}
				className={styles.key}
				data-neovim-key="ctrl"
				data-word=""
				density="compact"
				hierarchy={ctrl ? "secondary" : "tertiary"}
				onClick={() => onCtrl(!ctrl)}
				onPointerDown={keepFocus}
				tabIndex={-1}
			>
				ctrl
			</Button>
			{AFTER.map(key)}
		</div>
	);
}

const isWord = (shows: string) => shows.length > 1;

function keepFocus(event: PointerEvent): void {
	event.preventDefault();
}
