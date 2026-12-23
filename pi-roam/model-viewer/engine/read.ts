// A model file as a three.js scene, read by its format's loader.

import {
	type AnimationClip,
	type BufferGeometry,
	DoubleSide,
	Group,
	LoadingManager,
	type Material,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	type Object3D,
	Points,
	PointsMaterial,
	Texture,
	TextureLoader,
	type WebGLRenderer,
} from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader, type GLTFParser } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { USDLoader } from "three/addons/loaders/USDLoader.js";
// @ts-expect-error: `@types/three` leaves it out.
import { USDComposer } from "three/addons/loaders/usd/USDComposer.js";
import type { ModelSource } from "./contract.ts";
import { dataBytes } from "./data-url.ts";
import { dracoLoader, ktx2Loader } from "./decoders.ts";
import { localGltf } from "./gltf-parts.ts";
import { objMissing, plyMissing } from "./text-parts.ts";

export type ReadModel = {
	readonly root: Object3D;
	readonly clips: readonly AnimationClip[];
	readonly missing: readonly string[];
	readonly badPictures: number;
	readonly unknown: readonly string[];
	/** Whether the file has shapes, `false` when they are all in other files. */
	readonly shapes: boolean;
};

/** Reads `source`; rejects with the loader's error for a file it can't read. */
export async function readModel(source: ModelSource, renderer: WebGLRenderer): Promise<ReadModel> {
	const { bytes, format } = source;
	if (format === "glb" || format === "gltf") return await readGltf(source, renderer);
	if (format === "usdz") return await readUsdz(bytes);
	const plain = { clips: [], badPictures: 0, unknown: [], shapes: true };
	if (format === "obj") {
		const text = new TextDecoder().decode(bytes);
		return { ...plain, root: withClay(new OBJLoader().parse(text)), missing: objMissing(text) };
	}
	if (format === "ply") {
		const geometry = new PLYLoader().parse(bytes);
		// The loader gives a PLY an index for its faces: without one it is a cloud of points.
		return { ...plain, root: shapeOf(geometry, geometry.index === null), missing: plyMissing(bytes) };
	}
	const root = shapeOf(new STLLoader().parse(bytes), false);
	// An STL's Z is up, by the custom of the printers it is made for.
	root.rotation.x = -Math.PI / 2;
	return { ...plain, root, missing: [] };
}

/** What a shape without a material of its own is drawn in: a mid grey that stands off a light and a dark pane. */
function clay(vertexColors: boolean): MeshStandardMaterial {
	const color = vertexColors ? 0xffffff : 0xaeb4bd;
	return new MeshStandardMaterial({ color, roughness: 0.65, metalness: 0, side: DoubleSide, vertexColors });
}

/** `geometry` as a surface, a `cloud` as its points. */
function shapeOf(geometry: BufferGeometry, cloud: boolean): Object3D {
	const colors = geometry.hasAttribute("color");
	const group = new Group();
	if (cloud) {
		const color = colors ? 0xffffff : 0x8a929e;
		const material = new PointsMaterial({ color, size: 2, sizeAttenuation: false, vertexColors: colors });
		group.add(new Points(geometry, material));
		return group;
	}
	if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
	group.add(new Mesh(geometry, clay(colors)));
	return group;
}

/** OBJ `root` in clay: its materials are in a file of their own. */
function withClay(root: Object3D): Object3D {
	const materials = new Map<boolean, Material>();
	root.traverse((object) => {
		if (!(object instanceof Mesh)) return;
		const geometry = object.geometry as BufferGeometry;
		if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
		const colors = geometry.hasAttribute("color");
		let material = materials.get(colors);
		if (material === undefined) {
			material = clay(colors);
			materials.set(colors, material);
		}
		for (const old of [object.material].flat() as Material[]) old.dispose();
		object.material = material;
	});
	return root;
}

/** The glTF extensions `GLTFLoader` or this engine reads. */
const KNOWN = new Set([
	"KHR_draco_mesh_compression",
	"KHR_lights_punctual",
	"KHR_materials_anisotropy",
	"KHR_materials_clearcoat",
	"KHR_materials_diffuse_roughness",
	"KHR_materials_dispersion",
	"KHR_materials_emissive_strength",
	"KHR_materials_ior",
	"KHR_materials_iridescence",
	"KHR_materials_sheen",
	"KHR_materials_specular",
	"KHR_materials_transmission",
	"KHR_materials_unlit",
	"KHR_materials_volume",
	"KHR_mesh_quantization",
	"KHR_meshopt_compression",
	"KHR_texture_basisu",
	"KHR_texture_transform",
	"EXT_materials_bump",
	"EXT_mesh_gpu_instancing",
	"EXT_meshopt_compression",
	"EXT_texture_avif",
	"EXT_texture_webp",
]);

async function readGltf(source: ModelSource, renderer: WebGLRenderer): Promise<ReadModel> {
	const local = localGltf(source.bytes);
	const { missing, shapes } = local;
	const unknown = local.required.filter((name) => !KNOWN.has(name));
	if (!shapes) return { root: new Group(), clips: [], missing, badPictures: 0, unknown, shapes };
	const draco = dracoLoader(source.decoders.draco);
	const ktx2 = ktx2Loader(source.decoders.basis, renderer);
	const badPictures = new Set<number>();
	const pictures = new TextureLoader();
	const loader = new GLTFLoader();
	loader.setDRACOLoader(draco);
	loader.setKTX2Loader(ktx2);
	loader.setMeshoptDecoder(MeshoptDecoder);
	loader.register((parser: GLTFParser) => {
		// The loader's own ways fetch `data:` and `blob:` addresses, which the page's policy refuses: a buffer's bytes
		// are read here, a picture through an `img`.
		const inside = parser as unknown as { fileLoader: unknown; textureLoader: unknown };
		inside.fileLoader = {
			load(url: string, done: (bytes: ArrayBuffer) => void, _progress: unknown, failed: (error: unknown) => void) {
				try {
					done(dataBytes(url));
				} catch (error) {
					failed(error);
				}
			},
		};
		inside.textureLoader = pictures;
		const loadImage = parser.loadImageSource.bind(parser);
		parser.loadImageSource = (index, from) => {
			const loading = loadImage(index, from);
			loading.catch(() => {
				badPictures.add(index);
			});
			return loading;
		};
		return { name: "JL_one_file" };
	});
	try {
		const gltf = await loader.parseAsync(local.bytes, "");
		const root = gltf.scene ?? gltf.scenes[0] ?? new Group();
		root.traverse((object) => {
			if (!(object instanceof Mesh)) return;
			// An unlit material is drawn as its picture is; the tone curve is for lit ones.
			for (const material of [object.material].flat() as Material[])
				if (material instanceof MeshBasicMaterial) material.toneMapped = false;
		});
		return { root, clips: gltf.animations, missing, badPictures: badPictures.size, unknown, shapes };
	} finally {
		draco.dispose();
		ktx2.dispose();
	}
}

/** One white dot: what a picture in another file is drawn as, its material's own colour then showing. */
const WHITE = "data:image/gif;base64,R0lGODdhAQABAIAAAP///////ywAAAAAAQABAAACAkQBADs=";

async function readUsdz(bytes: ArrayBuffer): Promise<ReadModel> {
	if (new TextDecoder("latin1").decode(bytes.slice(0, 2)) !== "PK") throw new Error("it is no USDZ package");
	const missing = new Set<string>();
	let badPictures = 0;
	let loads = 0;
	const manager = new LoadingManager();
	// The package's own pictures come as blobs; any other address is a file beside it.
	manager.setURLModifier((url) => {
		if (url.startsWith("blob:")) return url;
		missing.add(url);
		return WHITE;
	});
	manager.onStart = () => {
		loads++;
	};
	manager.onError = () => {
		badPictures++;
	};
	const pictures = new Promise<void>((resolve) => {
		manager.onLoad = resolve;
	});
	const root = namingMissing(missing, () => new USDLoader(manager).parse(bytes));
	if (loads > 0) await pictures;
	root.traverse((object) => {
		if (!(object instanceof Mesh)) return;
		for (const material of [object.material].flat() as Record<string, unknown>[])
			for (const [name, value] of Object.entries(material))
				if (value instanceof Texture && value.image === null) material[name] = null;
	});
	return { root, clips: root.animations, missing: [...missing], badPictures, unknown: [], shapes: true };
}

/** Runs `parse`, in which the loader leaves out layers in other files without a word: `missing` gets their names. */
function namingMissing<T>(missing: Set<string>, parse: () => T): T {
	type Composer = {
		assets: Record<string, unknown>;
		_resolveFilePath(path: string): string;
		_resolveReference(reference: string, variants?: object): unknown;
	};
	const composer = USDComposer.prototype as unknown as Composer;
	const resolve = composer._resolveReference;
	composer._resolveReference = function (reference, variants) {
		const path = /@([^@]+)@/.exec(reference)?.[1];
		if (path !== undefined && this.assets[this._resolveFilePath(path)] === undefined) missing.add(path);
		return resolve.call(this, reference, variants);
	};
	try {
		return parse();
	} finally {
		composer._resolveReference = resolve;
	}
}
