// The plugin's texts people read: the counts under an answer, and the card's.

import type { Missed } from "./own.ts";
import { turnReviewPlugin } from "./plugin.ts";

const files = (count: number) => (count === 1 ? "1 file" : `${count} files`);
const calls = (count: number) => (count === 1 ? "1 tool call" : `${count} tool calls`);
const dateien = (count: number) => (count === 1 ? "1 Datei" : `${count} Dateien`);
const aufrufe = (count: number) => (count === 1 ? "1 Tool-Aufruf" : `${count} Tool-Aufrufe`);

const MISSED: Readonly<Record<Missed["why"], (folder: string, count: number) => string>> = {
	entries: (folder) => `${folder} has too many files to compare. What commands changed there may be missing here.`,
	time: (folder) => `Comparing ${folder} took too long. What commands changed there may be missing here.`,
	home: (folder) =>
		`${folder} is not looked through, as it is a home folder or holds one. What commands changed there may be missing here.`,
	unreadable: (folder) => `${folder} could not be read. What commands changed there may be missing here.`,
	git: (folder) => `Git could not compare ${folder}. What commands changed there may be missing here.`,
	many: (folder, count) => `${count} files changed in ${folder}. Only the first are listed.`,
};
const FEHLT: typeof MISSED = {
	entries: (folder) =>
		`${folder} hat zu viele Dateien zum Vergleichen. Was Befehle dort geändert haben, kann hier fehlen.`,
	time: (folder) =>
		`Der Vergleich von ${folder} hat zu lange gedauert. Was Befehle dort geändert haben, kann hier fehlen.`,
	home: (folder) =>
		`${folder} wird nicht durchsucht, weil es ein Home-Ordner ist oder einen enthält. Was Befehle dort geändert haben, kann hier fehlen.`,
	unreadable: (folder) => `${folder} konnte nicht gelesen werden. Was Befehle dort geändert haben, kann hier fehlen.`,
	git: (folder) => `Git konnte ${folder} nicht vergleichen. Was Befehle dort geändert haben, kann hier fehlen.`,
	many: (folder, count) => `${count} Dateien haben sich in ${folder} geändert. Nur die ersten sind aufgeführt.`,
};

export const messages = turnReviewPlugin.messages({
	en: {
		files,
		calls,
		reviewFiles: (count: number, added: number, removed: number) =>
			`Review ${files(count)}: ${added} lines added, ${removed} removed`,
		reviewCalls: (count: number) => `Review ${calls(count)}`,
		failedCount: (count: number) => `${count} failed`,
		showFailed: (count: number) => `${count} failed: show ${count === 1 ? "it" : "the first"}`,
		failed: "Failed",
		cancelled: "Cancelled",
		card: "What this turn did",
		shown: "Show",
		close: "Close",
		loading: "Loading…",
		loadFailed: "This could not be loaded.",
		retry: "Try again",
		nothing: "Nothing is kept of this turn.",
		noText: "No text to show.",
		missed: (why: Missed["why"], folder: string, count: number) => MISSED[why](folder, count),
		openFile: "Open in File pane",
		showText: "Show changed text",
		unseen: "Changed by a command outside git, so the lines that changed are not known.",
		unseenDeleted: "Deleted by a command outside git, so what it held is not known.",
		wasDeleted: "This file was deleted.",
		goneSince: "This file is gone since this turn.",
		changedSince: "Changed since this turn, shown as it is now",
		notKnownWhere: "This turn is from before previews, so the file can't be shown here.",
		noViewer: "No installed plugin shows 3D models.",
		noPicture: "This picture can't be shown.",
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
		showFailed: (count: number) => `${count} fehlgeschlagen: ${count === 1 ? "" : "den ersten "}anzeigen`,
		failed: "Fehlgeschlagen",
		cancelled: "Abgebrochen",
		card: "Was in dieser Runde geschah",
		shown: "Anzeigen",
		close: "Schließen",
		loading: "Lädt…",
		loadFailed: "Das konnte nicht geladen werden.",
		retry: "Noch einmal versuchen",
		nothing: "Von dieser Runde ist nichts aufbewahrt.",
		noText: "Kein Text zum Anzeigen.",
		missed: (why: Missed["why"], folder: string, count: number) => FEHLT[why](folder, count),
		openFile: "Im Dateibereich öffnen",
		showText: "Geänderten Text zeigen",
		unseen: "Von einem Befehl außerhalb von Git geändert, daher sind die geänderten Zeilen nicht bekannt.",
		unseenDeleted: "Von einem Befehl außerhalb von Git gelöscht, daher ist der Inhalt nicht bekannt.",
		wasDeleted: "Diese Datei wurde gelöscht.",
		goneSince: "Diese Datei gibt es seit dieser Runde nicht mehr.",
		changedSince: "Seit dieser Runde geändert, hier der jetzige Stand",
		notKnownWhere: "Diese Runde ist von vor der Vorschau, daher lässt sich die Datei hier nicht zeigen.",
		noViewer: "Kein installiertes Plugin zeigt 3D-Modelle.",
		noPicture: "Dieses Bild lässt sich nicht zeigen.",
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
