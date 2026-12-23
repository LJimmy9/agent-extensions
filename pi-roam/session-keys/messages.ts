// The plugin's texts people read: the command's title in the keys editor.

import { sessionKeysPlugin } from "./plugin.ts";

export const messages = sessionKeysPlugin.messages({
	en: {
		openRailSession: "Open session in sidebar",
	},
	de: {
		openRailSession: "Sitzung in der Seitenleiste öffnen",
	},
});
