// The model files the viewer opens: their extensions, and the MIME types their names say.

import type { FileType } from "@earendil-works/pi-roam/v1/files";
import type { ModelFormat } from "./engine/contract.ts";

export const MODEL_TYPES: readonly (FileType & { readonly extension: ModelFormat })[] = [
	{ extension: "glb", type: "model/gltf-binary" },
	{ extension: "gltf", type: "model/gltf+json" },
	{ extension: "stl", type: "model/stl" },
	{ extension: "obj", type: "model/obj" },
	{ extension: "ply", type: "model/ply" },
	{ extension: "usdz", type: "model/vnd.usdz+zip" },
];

/** The largest file opened: past it a phone's browser runs out of memory before it draws. */
export const MODEL_MAX = 256 * 1024 * 1024;

/** The format file `name`'s extension says. */
export function formatOf(name: string): ModelFormat | undefined {
	const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
	return MODEL_TYPES.find((each) => each.extension === extension)?.extension;
}
