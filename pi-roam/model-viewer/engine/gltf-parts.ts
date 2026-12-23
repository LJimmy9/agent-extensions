// A glTF file made whole in itself: what refers to other files is taken out of it, and named. The viewer gets one
// file's bytes and can't read its neighbours; three.js would ask Pi's server for them by their names, and give up the
// whole model over one it doesn't get.

type Json = Record<string, unknown>;

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

export type LocalGltf = {
	readonly bytes: ArrayBuffer;
	/** The other files it names, each once. */
	readonly missing: readonly string[];
	/** Whether a shape it draws is left: `false` with `missing` set when all were in other files. */
	readonly shapes: boolean;
	/** The extensions it says a viewer must know. */
	readonly required: readonly string[];
};

/** `bytes` (a `.glb` or a `.gltf`) without what lies in other files; throws, saying why, for a file that is no glTF. */
export function localGltf(bytes: ArrayBuffer): LocalGltf {
	const { json, binary } = parts(bytes);
	const version = (json.asset as Json | undefined)?.version;
	if (typeof version !== "string") throw new Error("no glTF: it names no glTF version");
	if (!version.startsWith("2")) throw new Error(`glTF ${version}, only glTF 2 can be read`);
	const required = list<unknown>(json.extensionsRequired).filter((name) => typeof name === "string");
	const missing = takeOut(json);
	const shapes = list<Json>(json.meshes).some((mesh) => list(mesh.primitives).length > 0);
	return { bytes: missing.length === 0 ? bytes : joined(json, binary), missing, shapes, required };
}

function parts(bytes: ArrayBuffer): { json: Json; binary: Uint8Array | undefined } {
	const view = new DataView(bytes);
	if (bytes.byteLength < 4 || view.getUint32(0, true) !== GLB_MAGIC) return { json: jsonOf(bytes), binary: undefined };
	if (bytes.byteLength < 20) throw new Error("the file ends early");
	const version = view.getUint32(4, true);
	if (version !== 2) throw new Error(`glTF ${version}, only glTF 2 can be read`);
	const length = view.getUint32(8, true);
	if (length > bytes.byteLength) throw new Error(`the file ends early: ${bytes.byteLength} of ${length} bytes`);
	let json: Json | undefined;
	let binary: Uint8Array | undefined;
	for (let at = 12; at + 8 <= length; ) {
		const size = view.getUint32(at, true);
		const type = view.getUint32(at + 4, true);
		if (at + 8 + size > length) throw new Error("a part of the file is longer than the file");
		const chunk = new Uint8Array(bytes, at + 8, size);
		if (type === JSON_CHUNK) json ??= jsonOf(chunk);
		else if (type === BIN_CHUNK) binary ??= chunk;
		at += 8 + size;
	}
	if (json === undefined) throw new Error("the file has no description of its scene");
	return { json, binary };
}

function jsonOf(bytes: ArrayBuffer | Uint8Array): Json {
	const json: unknown = JSON.parse(new TextDecoder().decode(bytes));
	if (typeof json !== "object" || json === null || Array.isArray(json)) throw new Error("no glTF");
	return json as Json;
}

/** The two parts as a `.glb`. */
function joined(json: Json, binary: Uint8Array | undefined): ArrayBuffer {
	const text = new TextEncoder().encode(JSON.stringify(json));
	const padded = (size: number) => Math.ceil(size / 4) * 4;
	const total = 20 + padded(text.length) + (binary === undefined ? 0 : 8 + padded(binary.length));
	const bytes = new Uint8Array(total);
	const view = new DataView(bytes.buffer);
	view.setUint32(0, GLB_MAGIC, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, padded(text.length), true);
	view.setUint32(16, JSON_CHUNK, true);
	bytes.fill(0x20, 20, 20 + padded(text.length));
	bytes.set(text, 20);
	if (binary !== undefined) {
		const at = 20 + padded(text.length);
		view.setUint32(at, padded(binary.length), true);
		view.setUint32(at + 4, BIN_CHUNK, true);
		bytes.set(binary, at + 8);
	}
	return bytes.buffer;
}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value : []);
const outside = (uri: unknown): uri is string => typeof uri === "string" && !/^data:/i.test(uri);

/** Takes what needs another file out of `json` and answers those files' names. */
function takeOut(json: Json): string[] {
	const buffers = list<Json>(json.buffers);
	const images = list<Json>(json.images);
	const names = [...buffers, ...images].map(({ uri }) => uri).filter(outside);
	if (names.length === 0) return [];

	const noView = list<Json>(json.bufferViews).map((view) => {
		// A compressed view's own `buffer` is only where a viewer without the decoder would look.
		const packed = Object.values((view.extensions ?? {}) as Json).find(
			(extension) => typeof (extension as Json | null)?.buffer === "number",
		) as Json | undefined;
		return outside(buffers[(packed ?? view).buffer as number]?.uri);
	});
	const lostView = (index: unknown) => typeof index === "number" && noView[index] === true;
	const noAccessor = list<Json>(json.accessors).map((accessor) => {
		const sparse = accessor.sparse as { indices?: Json; values?: Json } | undefined;
		return [accessor, sparse?.indices, sparse?.values].some((each) => lostView(each?.bufferView));
	});
	const lost = (index: unknown) => typeof index === "number" && noAccessor[index] === true;

	for (const mesh of list<Json>(json.meshes))
		mesh.primitives = list<Json>(mesh.primitives).filter((primitive) => {
			const draco = (primitive.extensions as Json | undefined)?.KHR_draco_mesh_compression as Json | undefined;
			if (draco !== undefined) return !lostView(draco.bufferView);
			const used = [primitive.attributes, ...list(primitive.targets)].flatMap((each) => Object.values(each ?? {}));
			return ![primitive.indices, ...used].some(lost);
		});
	const empty = list<Json>(json.meshes).map((mesh) => list(mesh.primitives).length === 0);
	for (const node of list<Json>(json.nodes)) {
		if (empty[node.mesh as number]) delete node.mesh;
		const instances = (node.extensions as Json | undefined)?.EXT_mesh_gpu_instancing as Json | undefined;
		if (Object.values(instances?.attributes ?? {}).some(lost))
			delete (node.extensions as Json).EXT_mesh_gpu_instancing;
	}
	for (const skin of list<Json>(json.skins)) if (lost(skin.inverseBindMatrices)) delete skin.inverseBindMatrices;
	json.animations = list<Json>(json.animations).filter(
		(clip) => !list<Json>(clip.samplers).some((sampler) => lost(sampler.input) || lost(sampler.output)),
	);

	const noImage = images.map((image) => outside(image.uri) || lostView(image.bufferView));
	const noTexture = list<Json>(json.textures).map((texture) => {
		const packed = Object.values((texture.extensions ?? {}) as Json).find(
			(extension) => typeof (extension as Json | null)?.source === "number",
		) as Json | undefined;
		return noImage[(packed ?? texture).source as number] === true;
	});
	for (const material of list<Json>(json.materials)) {
		// Without its picture a glow would light the whole surface.
		if (noTexture[(material.emissiveTexture as Json | undefined)?.index as number]) delete material.emissiveFactor;
		withoutTextures(material, noTexture);
	}
	for (const image of images) if (outside(image.uri)) delete image.uri;
	return [...new Set(names)].map(readable);
}

/** Deletes each reference to a lost texture below `value`: an object under a name ending in `Texture`. */
function withoutTextures(value: Json, lost: readonly boolean[]): void {
	for (const [key, each] of Object.entries(value)) {
		if (typeof each !== "object" || each === null) continue;
		if (/texture$/i.test(key) && lost[(each as Json).index as number]) delete value[key];
		else withoutTextures(each as Json, lost);
	}
}

/** The name a person knows the file by: spaces and the like are written `%20` in a glTF. */
function readable(uri: string): string {
	try {
		return decodeURIComponent(uri);
	} catch {
		return uri;
	}
}
