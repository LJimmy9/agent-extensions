// The other files an OBJ or a PLY names: its materials, its picture.

/** The material files OBJ `text` names, each once. */
export function objMissing(text: string): string[] {
	return [...new Set([...text.matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t]*\r?$/gm)].map((match) => match[1]!))];
}

/** The pictures the head of PLY `bytes` names (`comment TextureFile`), each once. */
export function plyMissing(bytes: ArrayBuffer): string[] {
	const text = new TextDecoder("latin1").decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 65_536)));
	const head = text.slice(0, Math.max(0, text.indexOf("end_header")));
	return [
		...new Set([...head.matchAll(/^comment[ \t]+TextureFile[ \t]+(.+?)[ \t]*\r?$/gim)].map((match) => match[1]!)),
	];
}
