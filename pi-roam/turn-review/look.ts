// Which files are shown as what they are, by their names (`isPicture`, `isModel`), and how large a picture is drawn
// (`stepped`). Plain functions.

/** What an `img` draws. No SVG: that is a document, shown as its text. */
const PICTURES: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico"]);
const MODELS: ReadonlySet<string> = new Set(["glb", "gltf", "stl", "obj", "ply", "fbx", "3mf", "usdz", "dae"]);

export function isPicture(path: string): boolean {
	return PICTURES.has(extensionOf(path) ?? "");
}

export function isModel(path: string): boolean {
	return MODELS.has(extensionOf(path) ?? "");
}

/** A file's extension, lower case without its dot; none for a name without one. */
export function extensionOf(path: string): string | undefined {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const dot = name.lastIndexOf(".");
	return dot <= 0 ? undefined : name.slice(dot + 1).toLowerCase();
}

type Size = { readonly width: number; readonly height: number };

/** The most pixels of a picture that is enlarged: sprites and icons. */
const SMALL = 256 * 256;

/**
 * How large (CSS px) a picture of `size` is drawn in `room` on a screen of `density`: a small one enlarged so that each
 * of its pixels takes the same whole number of the screen's (`sharp`), a large one made to fit, any other as it is.
 */
export function stepped({ width, height }: Size, room: Size, density: number): Size & { readonly sharp: boolean } {
	const fit = Math.min(room.width / width, room.height / height);
	const steps = Math.floor(fit * density);
	if (width * height <= SMALL && steps >= 1) {
		const scale = steps / density;
		return { width: width * scale, height: height * scale, sharp: true };
	}
	const scale = Math.min(1, fit);
	return { width: width * scale, height: height * scale, sharp: false };
}
