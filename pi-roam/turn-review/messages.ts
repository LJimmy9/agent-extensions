// The plugin's texts people read: the counts under an answer, and the card's.

import { turnReviewPlugin } from "./plugin.ts";

const files = (count: number) => (count === 1 ? "1 file" : `${count} files`);
const calls = (count: number) => (count === 1 ? "1 tool call" : `${count} tool calls`);
const dateien = (count: number) => (count === 1 ? "1 Datei" : `${count} Dateien`);
const aufrufe = (count: number) => (count === 1 ? "1 Tool-Aufruf" : `${count} Tool-Aufrufe`);

export const messages = turnReviewPlugin.messages({
	en: {
		files,
		calls,
		reviewFiles: (count: number, added: number, removed: number) =>
			`Review ${files(count)}: ${added} lines added, ${removed} removed`,
		reviewCalls: (count: number) => `Review ${calls(count)}`,
		failedCount: (count: number) => `${count} failed`,
		failed: "Failed",
		cancelled: "Cancelled",
		card: "What this turn did",
		close: "Close",
		loading: "Loading…",
		loadFailed: "This could not be loaded.",
		retry: "Try again",
		nothing: "Nothing is kept of this turn.",
		noText: "No text to show.",
		tooLong: "Too long to show here. In a git repository, the Changes pane has it while it is not committed.",
		showLines: (count: number) => `Show ${count} lines`,
		script: (count: number) => `script, ${calls(count)}`,
		returned: "What it returned",
		code: "Script",
		noOutput: "Pi keeps the script's output, not each call's.",
		added: "Added",
		deleted: "Deleted",
		renamed: "Renamed",
		comment: (name: string) => `Comment on ${name}`,
		commentAgain: (name: string) => `Comment added. Comment on ${name} again`,
		commentHere: "Comment…",
		cancel: "Cancel",
		add: "Add to message",
	},
	de: {
		files: dateien,
		calls: aufrufe,
		reviewFiles: (count: number, added: number, removed: number) =>
			`${dateien(count)} ansehen: ${added} Zeilen hinzugefügt, ${removed} entfernt`,
		reviewCalls: (count: number) => `${aufrufe(count)} ansehen`,
		failedCount: (count: number) => `${count} fehlgeschlagen`,
		failed: "Fehlgeschlagen",
		cancelled: "Abgebrochen",
		card: "Was in dieser Runde geschah",
		close: "Schließen",
		loading: "Lädt…",
		loadFailed: "Das konnte nicht geladen werden.",
		retry: "Noch einmal versuchen",
		nothing: "Von dieser Runde ist nichts aufbewahrt.",
		noText: "Kein Text zum Anzeigen.",
		tooLong:
			"Zu lang, um es hier zu zeigen. In einem Git-Repository hat es der Changes-Bereich, solange es nicht committet ist.",
		showLines: (count: number) => `${count} Zeilen zeigen`,
		script: (count: number) => `Skript, ${aufrufe(count)}`,
		returned: "Was es zurückgab",
		code: "Skript",
		noOutput: "Pi bewahrt die Ausgabe des Skripts auf, nicht die jedes Aufrufs.",
		added: "Neu",
		deleted: "Gelöscht",
		renamed: "Umbenannt",
		comment: (name: string) => `${name} kommentieren`,
		commentAgain: (name: string) => `Kommentar hinzugefügt. ${name} noch einmal kommentieren`,
		commentHere: "Kommentar…",
		cancel: "Abbrechen",
		add: "Zur Nachricht",
	},
});
