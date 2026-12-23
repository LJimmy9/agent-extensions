import assert from "node:assert/strict";
import { it } from "node:test";
import { dataBytes } from "../engine/data-url.ts";
import { localGltf } from "../engine/gltf-parts.ts";
import { objMissing, plyMissing } from "../engine/text-parts.ts";
import { formatOf } from "../formats.ts";
import { box, boxGlb, boxGltf, boxWithPictureIn, glb, type Json } from "./models.ts";

const own = (bytes: Buffer): ArrayBuffer => new Uint8Array(bytes).buffer;
/** The scene a `.glb` describes. */
const sceneOf = (bytes: ArrayBuffer) => {
	const view = Buffer.from(bytes);
	return JSON.parse(view.subarray(20, 20 + view.readUInt32LE(12)).toString("utf8"));
};

it("knows a model by its extension, however it is written", () => {
	assert.equal(formatOf("Chair.GLB"), "glb");
	assert.equal(formatOf("a.b.stl"), "stl");
	assert.equal(formatOf("chair.blend"), undefined);
	assert.equal(formatOf("glb"), "glb");
});

it("leaves a model that is whole as it is", () => {
	for (const bytes of [own(boxGlb()), own(boxGltf())]) {
		const local = localGltf(bytes);
		assert.equal(local.bytes, bytes);
		assert.deepEqual(local.missing, []);
		assert.equal(local.shapes, true);
	}
});

it("takes out a picture in another file, its glow with it, and keeps the rest", () => {
	const { json, binary } = box();
	const texture = { index: 0 };
	const bytes = glb(
		{
			...json,
			images: [{ uri: "textures/red%20wood.png" }],
			materials: [
				{
					pbrMetallicRoughness: { baseColorTexture: texture, roughnessFactor: 0.6 },
					emissiveTexture: texture,
					emissiveFactor: [1, 1, 1],
					extensions: { KHR_materials_sheen: { sheenColorTexture: texture, sheenRoughnessFactor: 1 } },
				},
			],
		},
		binary,
	);
	const local = localGltf(own(bytes));
	assert.deepEqual(local.missing, ["textures/red wood.png"]);
	assert.equal(local.shapes, true);
	const scene = sceneOf(local.bytes);
	assert.deepEqual(scene.materials, [
		{
			pbrMetallicRoughness: { roughnessFactor: 0.6 },
			extensions: { KHR_materials_sheen: { sheenRoughnessFactor: 1 } },
		},
	]);
	// The box's own bytes are still behind the scene.
	assert.ok(Buffer.from(local.bytes).includes(binary));
});

it("takes out only the shapes and animations that lie in another file", () => {
	const { json, binary } = box({ moving: true });
	const views = json.bufferViews as Json[];
	const accessors = json.accessors as Json[];
	const elsewhere = { buffer: 1, byteOffset: 0, byteLength: 432 };
	const position = accessors.length;
	const bytes = glb(
		{
			...json,
			buffers: [...(json.buffers as Json[]), { byteLength: 432, uri: "more.bin" }],
			bufferViews: [...views, elsewhere],
			accessors: [...accessors, { bufferView: views.length, componentType: 5126, count: 36, type: "VEC3" }],
			nodes: [{ mesh: 0 }, { mesh: 1 }],
			meshes: [...(json.meshes as Json[]), { primitives: [{ attributes: { POSITION: position } }] }],
			animations: [
				...(json.animations as Json[]),
				{
					samplers: [{ input: 0, output: position }],
					channels: [{ sampler: 0, target: { node: 1, path: "scale" } }],
				},
			],
		},
		binary,
	);
	const local = localGltf(own(bytes));
	assert.deepEqual(local.missing, ["more.bin"]);
	assert.equal(local.shapes, true);
	const scene = sceneOf(local.bytes);
	assert.deepEqual(scene.nodes, [{ mesh: 0 }, {}]);
	assert.equal(scene.animations.length, 2);
});

it("says when every shape lies in another file", () => {
	const local = localGltf(own(boxGltf("scene.bin")));
	assert.deepEqual(local.missing, ["scene.bin"]);
	assert.equal(local.shapes, false);
});

it("asks for nothing on the web either", () => {
	const local = localGltf(own(boxWithPictureIn("https://example.com/wood.png")));
	assert.deepEqual(local.missing, ["https://example.com/wood.png"]);
	assert.ok(!Buffer.from(local.bytes).includes("example.com"));
});

it("refuses a damaged file with the reason", () => {
	const whole = boxGlb();
	assert.throws(() => localGltf(own(whole.subarray(0, whole.length - 40))), /ends early/);
	assert.throws(() => localGltf(own(whole.subarray(0, 10))), /ends early/);
	assert.throws(() => localGltf(own(glb({ asset: { version: "1.0" } }))), /glTF 1\.0/);
	assert.throws(() => localGltf(own(Buffer.from("not a model"))));
	assert.throws(() => localGltf(own(Buffer.alloc(0))));
	const long = Buffer.from(whole);
	long.writeUInt32LE(0xfffffff0, 12);
	assert.throws(() => localGltf(own(long)), /longer than the file/);
});

it("names the other files of an OBJ and a PLY", () => {
	assert.deepEqual(objMissing("# made\r\nmtllib my chair.mtl\r\nv 0 0 0\nmtllib my chair.mtl\n"), ["my chair.mtl"]);
	assert.deepEqual(objMissing("v 0 0 0\n# mtllib no.mtl\n"), []);
	const head = "ply\nformat ascii 1.0\ncomment TextureFile skin.png\nend_header\ncomment TextureFile no.png\n";
	assert.deepEqual(plyMissing(own(Buffer.from(head))), ["skin.png"]);
});

it("reads a data address in both its forms", () => {
	const text = (url: string) => Buffer.from(dataBytes(url)).toString("latin1");
	assert.equal(text("data:application/octet-stream;base64,AAH/"), "\x00\x01\xff");
	assert.equal(text("data:text/plain,a%20b"), "a b");
	assert.throws(() => dataBytes("model.bin"));
});
