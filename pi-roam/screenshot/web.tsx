// The page facet: a camera button above every session's message box. A tap makes a picture of the page, as it looks at
// that moment, and attaches it to the message being written there.
//
// The composer offers no slot above its field, so the button is a part of the `below` slot, which every composer draws
// and never folds into More: it draws nothing there and stands above the field itself (`place.ts`). That replaces no
// part of the page, so it goes with whatever other plugins do to them.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ScreenshotButton } from "./button.tsx";
import { messages } from "./messages.ts";
import { screenshotPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "below", part: screenshotPlugin.id("button"), component: ScreenshotButton });
	self.contribute(Translations, messages.translations);
});
