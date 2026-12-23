// The model viewer on the server: the model files' types (the download route's), and the page's permission to compile
// WebAssembly (the Draco, Meshopt and Basis decoders). `'wasm-unsafe-eval'` allows that only, never `eval`; Pi's
// terminals ask for the same.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { MODEL_TYPES } from "./formats.ts";
import { modelViewerPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	fileTypes(self, MODEL_TYPES);
	contribute(host, modelViewerPlugin.id("page-wasm"), (page) =>
		page.contribute(Http, { csp: { "script-src": ["'wasm-unsafe-eval'"] } }),
	);
});
