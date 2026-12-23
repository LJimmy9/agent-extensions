// The plugin's texts people read: the button and what it says it did, a send that waits, and what went wrong.

import { screenshotPlugin } from "./plugin.ts";

export const messages = screenshotPlugin.messages({
	en: {
		take: "Add a screenshot to the message",
		working: "Taking a screenshot…",
		done: "Screenshot added to the message",
		frame: "Embedded content, not in the screenshot",
		failed: "The screenshot couldn't be made.",
		late: "The screenshot took too long, so it was stopped. The connection may be slow.",
		nowhere: "This message box doesn't take files.",
		unsent: "Your message wasn't sent.",
		left: "Your message isn't sent yet. The screenshot is in it now.",
		sending: "Sending with the screenshot…",
		without: "Send without it",
		send: "Send",
		again: "Try again",
		save: "Save",
		close: "Close",
	},
	de: {
		take: "Screenshot in die Nachricht einfügen",
		working: "Screenshot wird gemacht…",
		done: "Screenshot in die Nachricht eingefügt",
		frame: "Eingebetteter Inhalt, nicht im Screenshot",
		failed: "Der Screenshot konnte nicht gemacht werden.",
		late: "Der Screenshot hat zu lange gedauert und wurde abgebrochen. Vielleicht ist die Verbindung langsam.",
		nowhere: "Dieses Nachrichtenfeld nimmt keine Dateien an.",
		unsent: "Deine Nachricht wurde nicht gesendet.",
		left: "Deine Nachricht ist noch nicht gesendet. Der Screenshot ist jetzt drin.",
		sending: "Wird mit dem Screenshot gesendet…",
		without: "Ohne senden",
		send: "Senden",
		again: "Erneut versuchen",
		save: "Sichern",
		close: "Schließen",
	},
});
