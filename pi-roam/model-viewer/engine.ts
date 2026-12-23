// The loading of the 3D engine, once the first model is opened. The engine itself
// (`engine/`, with three.js) is no part of the page's script: `scripts/build.ts` builds it into `built/`, whose files
// are the plugin's assets. They end in `.JS`: Pi's build takes the first
// output ending in `.js` for the facet's own script, and an asset so named would take its place; the server types
// both spellings as JavaScript.

import basisScript from "./built/basis.JS?url";
import basisWasm from "./built/basis.wasm?url";
import dracoScript from "./built/draco.JS?url";
import dracoWasm from "./built/draco.wasm?url";
import engineScript from "./built/engine.JS?url";

import { ENGINE_READY, type ModelEngine, type ModelSource } from "./engine/contract.ts";

export const DECODERS: ModelSource["decoders"] = {
	draco: { script: dracoScript, wasm: dracoWasm },
	basis: { script: basisScript, wasm: basisWasm },
};

let loading: Promise<ModelEngine> | undefined;

/** The engine, loaded once a page; a load that failed is tried again by the next model. */
export function modelEngine(): Promise<ModelEngine> {
	loading ??= load().catch((error: unknown) => {
		loading = undefined;
		throw error;
	});
	return loading;
}

function load(): Promise<ModelEngine> {
	return new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.addEventListener(ENGINE_READY, (event) => resolve((event as CustomEvent<ModelEngine>).detail));
		// After `resolve` this does nothing.
		script.addEventListener("load", () => {
			script.remove();
			reject(new Error("The 3D engine did not start"));
		});
		script.addEventListener("error", () => {
			script.remove();
			reject(new Error("The 3D engine did not load"));
		});
		script.src = engineScript;
		document.head.append(script);
	});
}
