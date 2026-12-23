// The model viewer on the page: a viewer of the File pane for model files, and those files' types.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { MODEL_TYPES } from "./formats.ts";
import { messages } from "./messages.ts";
import { ModelViewer } from "./model-viewer.tsx";
import { modelViewerPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	fileTypes(self, MODEL_TYPES);
	fileViewer(self, {
		viewer: modelViewerPlugin.id("model"),
		title: messages.message("title"),
		extensions: MODEL_TYPES.map(({ extension }) => extension),
		holds: "bytes",
		component: ModelViewer,
	});
	self.contribute(Translations, messages.translations);
});
