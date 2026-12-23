// Small models made here for the tests: a box as each format writes it.

import { crc32, deflateSync } from "node:zlib";

const CORNERS = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z] as const)));
/** Two triangles a side, turned outwards; a corner's number is `x * 4 + y * 2 + z`. */
const FACES = [
	[0, 1, 3],
	[0, 3, 2],
	[4, 6, 7],
	[4, 7, 5],
	[0, 4, 5],
	[0, 5, 1],
	[2, 3, 7],
	[2, 7, 6],
	[0, 2, 6],
	[0, 6, 4],
	[1, 5, 7],
	[1, 7, 3],
] as const;

export type Json = Record<string, unknown>;

const bytesOf = (view: ArrayBufferView) => Buffer.from(view.buffer, view.byteOffset, view.byteLength);

export function glb(json: Json, binary?: Buffer): Buffer {
	const text = Buffer.from(JSON.stringify(json));
	const chunk = (type: number, bytes: Buffer, fill: number) => {
		const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, fill)]);
		const head = Buffer.alloc(8);
		head.writeUInt32LE(padded.length, 0);
		head.writeUInt32LE(type, 4);
		return Buffer.concat([head, padded]);
	};
	const body = Buffer.concat([
		chunk(0x4e4f534a, text, 0x20),
		...(binary === undefined ? [] : [chunk(0x004e4942, binary, 0)]),
	]);
	const head = Buffer.alloc(12);
	head.writeUInt32LE(0x46546c67, 0);
	head.writeUInt32LE(2, 4);
	head.writeUInt32LE(12 + body.length, 8);
	return Buffer.concat([head, body]);
}

/** A PNG of `size` squares a side, in turns of two colours. */
export function png(size: number, one: readonly number[], other: readonly number[]): Buffer {
	const rows = Array.from({ length: size }, (_, y) => [
		0,
		...Array.from({ length: size }, (_, x) => ((x + y) % 2 === 0 ? one : other)).flat(),
	]);
	const chunk = (type: string, data: Buffer) => {
		const named = Buffer.concat([Buffer.from(type), data]);
		const size = Buffer.alloc(4);
		size.writeUInt32BE(data.length);
		const sum = Buffer.alloc(4);
		sum.writeUInt32BE(crc(named));
		return Buffer.concat([size, named, sum]);
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(size, 0);
	head.writeUInt32BE(size, 4);
	head.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", head),
		chunk("IDAT", deflateSync(Buffer.from(rows.flat()))),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

function crc(bytes: Buffer): number {
	let sum = 0xffffffff;
	for (const byte of bytes) {
		sum ^= byte;
		for (let bit = 0; bit < 8; bit++) sum = (sum >>> 1) ^ (sum & 1 ? 0xedb88320 : 0);
	}
	return (sum ^ 0xffffffff) >>> 0;
}

export type BoxOptions = {
	/** The edge's length, and where its corner stands. */
	readonly size?: number;
	readonly at?: number;
	/** Adds two clips: one turning it, one lifting it. */
	readonly moving?: boolean;
};

/** A box of twelve triangles with a checked picture on it, its glTF and its bytes. */
export function box({ size = 1, at = 0, moving = false }: BoxOptions = {}): { json: Json; binary: Buffer } {
	const corners = FACES.flat().map((corner) => CORNERS[corner]!);
	const parts: Buffer[] = [];
	const views: Json[] = [];
	const view = (bytes: Buffer) => {
		const byteOffset = parts.reduce((sum, part) => sum + part.length, 0);
		views.push({ buffer: 0, byteOffset, byteLength: bytes.length });
		parts.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
		return views.length - 1;
	};
	const floats = (values: readonly number[]) => view(bytesOf(new Float32Array(values)));
	const accessors: Json[] = [];
	const accessor = (type: string, count: number, values: readonly number[], more: Json = {}) =>
		accessors.push({ bufferView: floats(values), componentType: 5126, count, type, ...more }) - 1;
	const place = (value: number) => at + value * size;
	const position = accessor("VEC3", 36, corners.flat().map(place), {
		min: [place(0), place(0), place(0)],
		max: [place(1), place(1), place(1)],
	});
	const uv = accessor(
		"VEC2",
		36,
		corners.flatMap(([x, y, z], index) => (index < 12 ? [y, z] : index < 24 ? [x, z] : [x, y])),
	);
	const picture = view(png(8, [220, 70, 60], [240, 235, 220]));
	const json: Json = {
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: position, TEXCOORD_0: uv }, material: 0 }] }],
		materials: [
			{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.6 } },
		],
		textures: [{ source: 0, sampler: 0 }],
		samplers: [{ magFilter: 9728 }],
		images: [{ bufferView: picture, mimeType: "image/png" }],
		accessors,
		bufferViews: views,
	};
	if (moving) {
		const input = accessor("SCALAR", 2, [0, 1], { min: [0], max: [1] });
		const turn = accessor("VEC4", 2, [0, 0, 0, 1, 0, 1, 0, 0]);
		const lift = accessor("VEC3", 2, [0, 0, 0, 0, size / 2, 0]);
		const clip = (name: string, output: number, path: string) => ({
			name,
			samplers: [{ input, output }],
			channels: [{ sampler: 0, target: { node: 0, path } }],
		});
		json.animations = [clip("Turn", turn, "rotation"), clip("Lift", lift, "translation")];
	}
	const binary = Buffer.concat(parts);
	json.buffers = [{ byteLength: binary.length }];
	return { json, binary };
}

export const boxGlb = (options?: BoxOptions): Buffer => {
	const { json, binary } = box(options);
	return glb(json, binary);
};

/** The box as `.gltf`: its bytes in the file itself, or in `uri`. */
export function boxGltf(uri?: string): Buffer {
	const { json, binary } = box();
	const own = `data:application/octet-stream;base64,${binary.toString("base64")}`;
	return Buffer.from(JSON.stringify({ ...json, buffers: [{ byteLength: binary.length, uri: uri ?? own }] }));
}

/** The box as `.gltf` whose picture is in file `uri`. */
export function boxWithPictureIn(uri: string): Buffer {
	const json = JSON.parse(boxGltf().toString("utf8")) as Json;
	return Buffer.from(JSON.stringify({ ...json, images: [{ uri }] }));
}

export function stlText(): string {
	const facets = FACES.map((face) => {
		const corners = face.map((corner) => `vertex ${CORNERS[corner]!.join(" ")}`).join("\n");
		return `facet normal 0 0 0\nouter loop\n${corners}\nendloop\nendfacet`;
	});
	return `solid box\n${facets.join("\n")}\nendsolid box\n`;
}

export function stlBinary(): Buffer {
	const bytes = Buffer.alloc(84 + FACES.length * 50);
	bytes.writeUInt32LE(FACES.length, 80);
	FACES.forEach((face, index) => {
		const numbers = face.flatMap((corner) => [...CORNERS[corner]!]);
		numbers.forEach((value, place) => {
			bytes.writeFloatLE(value, 84 + index * 50 + 12 + place * 4);
		});
	});
	return bytes;
}

export function obj(materials?: string): string {
	const corners = CORNERS.map((corner) => `v ${corner.join(" ")}`);
	const faces = FACES.map((face) => `f ${face.map((corner) => corner + 1).join(" ")}`);
	return [...(materials === undefined ? [] : [`mtllib ${materials}`]), ...corners, ...faces, ""].join("\n");
}

/** The box as `.ply`: with its faces, or a cloud of its corners, each in a colour of its own. */
export function ply(faces: boolean): string {
	return [
		"ply",
		"format ascii 1.0",
		`element vertex ${CORNERS.length}`,
		"property float x",
		"property float y",
		"property float z",
		"property uchar red",
		"property uchar green",
		"property uchar blue",
		...(faces ? [`element face ${FACES.length}`, "property list uchar int vertex_indices"] : []),
		"end_header",
		...CORNERS.map((corner) => [...corner, ...corner.map((value) => 60 + value * 180)].join(" ")),
		...(faces ? FACES.map((face) => `3 ${face.join(" ")}`) : []),
		"",
	].join("\n");
}

/** The files of `entries` in a zip, stored as they are, each one's bytes at a multiple of 64 as USDZ asks. */
function zip(entries: Readonly<Record<string, Buffer>>): Buffer {
	const files: Buffer[] = [];
	const directory: Buffer[] = [];
	let at = 0;
	for (const [path, bytes] of Object.entries(entries)) {
		const name = Buffer.from(path);
		const fill = Buffer.alloc((64 - ((at + 30 + name.length) % 64)) % 64);
		const about = Buffer.alloc(26);
		about.writeUInt16LE(20, 0);
		about.writeUInt32LE(crc32(bytes), 10);
		about.writeUInt32LE(bytes.length, 14);
		about.writeUInt32LE(bytes.length, 18);
		about.writeUInt16LE(name.length, 22);
		about.writeUInt16LE(fill.length, 24);
		const entry = Buffer.alloc(46);
		entry.write("PK\x01\x02\x14\x00", 0, "latin1");
		about.copy(entry, 6, 0, 24);
		entry.writeUInt32LE(at, 42);
		directory.push(entry, name);
		files.push(Buffer.from("PK\x03\x04"), about, name, fill, bytes);
		at += 30 + name.length + fill.length + bytes.length;
	}
	const listed = Buffer.concat(directory);
	const end = Buffer.alloc(22);
	end.write("PK\x05\x06", 0, "latin1");
	end.writeUInt16LE(directory.length / 2, 8);
	end.writeUInt16LE(directory.length / 2, 10);
	end.writeUInt32LE(listed.length, 12);
	end.writeUInt32LE(at, 16);
	return Buffer.concat([...files, listed, end]);
}

/** A USDZ of the box, 100 units of a centimetre; its picture beside it in the package, or only named (`elsewhere`). */
export function usdz(elsewhere = false): Buffer {
	const corners = FACES.flat();
	const list = (values: readonly (readonly number[])[]) => values.map((each) => `(${each.join(", ")})`).join(", ");
	const text = `#usda 1.0
(
    defaultPrim = "Root"
    metersPerUnit = 0.01
    upAxis = "Y"
)

def Xform "Root"
{
    def Mesh "Box" (
        prepend apiSchemas = ["MaterialBindingAPI"]
    )
    {
        int[] faceVertexCounts = [${FACES.map(() => 3).join(", ")}]
        int[] faceVertexIndices = [${corners.join(", ")}]
        point3f[] points = [${list(CORNERS.map((corner) => corner.map((side) => side * 100)))}]
        texCoord2f[] primvars:st = [${list(corners.map((corner) => [CORNERS[corner]![0], CORNERS[corner]![1]]))}] (
            interpolation = "faceVarying"
        )
        uniform token subdivisionScheme = "none"
        rel material:binding = </Root/Skin>
    }

    def Material "Skin"
    {
        token outputs:surface.connect = </Root/Skin/Surface.outputs:surface>

        def Shader "Surface"
        {
            uniform token info:id = "UsdPreviewSurface"
            color3f inputs:diffuseColor.connect = </Root/Skin/Picture.outputs:rgb>
            float inputs:roughness = 0.6
            token outputs:surface
        }

        def Shader "Picture"
        {
            uniform token info:id = "UsdUVTexture"
            asset inputs:file = @squares.png@
            float2 inputs:st.connect = </Root/Skin/Reader.outputs:result>
            float3 outputs:rgb
        }

        def Shader "Reader"
        {
            uniform token info:id = "UsdPrimvarReader_float2"
            string inputs:varname = "st"
            float2 outputs:result
        }
    }
}
`;
	const picture = png(64, [210, 40, 30], [240, 225, 190]);
	return zip({ "box.usda": Buffer.from(text), ...(elsewhere ? {} : { "squares.png": picture }) });
}
