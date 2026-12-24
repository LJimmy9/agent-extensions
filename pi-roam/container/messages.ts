import { containerPlugin } from "./plugin.ts";

export const messages = containerPlugin.messages({
	en: {
		container: "Container",
		enter: "Work in a container of this chat's own. It starts empty. What isn't pushed is gone once you delete the chat.",
		leave: "This chat works in its container. Press to go back to its folder.",
		making: "Making the container. The first one takes a few minutes, as its image is built.",
		start: "New chat in a container",
		chat: "New session",
	},
	de: {
		container: "Container",
		enter: "In einem eigenen Container dieses Chats arbeiten. Er ist am Anfang leer. Was nicht gepusht ist, ist mit dem Löschen des Chats weg.",
		leave: "Dieser Chat arbeitet in seinem Container. Drücken, um in seinen Ordner zurückzugehen.",
		making: "Der Container wird angelegt. Der erste dauert ein paar Minuten, weil sein Image gebaut wird.",
		start: "Neuer Chat im Container",
		chat: "Neue Sitzung",
	},
});
