// The plugin's texts people read: the Quote pill, what says that a draft out of sight took a quote, the mark a quote of
// the Changes pane puts after lines of a file as it was before the change, the Changes pane's file checks with the bar
// that quotes the files picked, and the button in its head that expands or collapses all its files.

import { quoteSelectionPlugin } from "./plugin.ts";

export const messages = quoteSelectionPlugin.messages({
	en: {
		added: "Added to message",
		quote: "Quote",
		quoteLines: (count: number) => (count === 1 ? "Quote 1 line" : `Quote ${count} lines`),
		beforeChange: "(before the change)",
		pickFile: (path: string) => `Select ${path}`,
		filesBar: "Selected files",
		filesPicked: (count: number) => (count === 1 ? "1 file selected" : `${count} files selected`),
		picked: (count: number) => `${count} selected`,
		filesCount: (count: number) => (count === 1 ? "1 file" : `${count} files`),
		quoteFiles: "Quote the selected files in chat",
		commitFiles: "Commit",
		commitFilesTitle: "Commit the selected files",
		clearFiles: "Clear selection",
		expandAll: "Expand all",
		collapseAll: "Collapse all",
	},
	de: {
		added: "Zur Nachricht hinzugefügt",
		quote: "Zitieren",
		quoteLines: (count: number) => (count === 1 ? "1 Zeile zitieren" : `${count} Zeilen zitieren`),
		beforeChange: "(vor der Änderung)",
		pickFile: (path: string) => `${path} auswählen`,
		filesBar: "Ausgewählte Dateien",
		filesPicked: (count: number) => (count === 1 ? "1 Datei ausgewählt" : `${count} Dateien ausgewählt`),
		picked: (count: number) => `${count} ausgewählt`,
		filesCount: (count: number) => (count === 1 ? "1 Datei" : `${count} Dateien`),
		quoteFiles: "Die ausgewählten Dateien im Chat zitieren",
		commitFiles: "Committen",
		commitFilesTitle: "Die ausgewählten Dateien committen",
		clearFiles: "Auswahl aufheben",
		expandAll: "Alle aufklappen",
		collapseAll: "Alle zuklappen",
	},
});
