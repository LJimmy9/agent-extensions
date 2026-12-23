// What the page's facet asks of the 3D engine and gets back. Shared by both sides, so it imports neither.

export type ModelFormat = "glb" | "gltf" | "stl" | "obj" | "ply" | "usdz";

/** Where the engine finds a decoder: its worker's script and its WebAssembly. */
export type Decoder = { readonly script: string; readonly wasm: string };

/** What the viewer says of a model. */
export type ModelFacts = {
	readonly triangles: number;
	/** Points and lines, for a model without triangles. */
	readonly points: number;
	readonly lines: number;
	/** Width, height and depth. */
	readonly size: readonly [number, number, number];
	/** Whether `size` is in metres (glTF, USDZ); the other formats name no unit. */
	readonly metres: boolean;
	/** Its animations' names, empty for one without a name. */
	readonly clips: readonly string[];
	/** The other files it names, which the viewer can't read. */
	readonly missing: readonly string[];
	/** How many of the pictures it holds could not be read. */
	readonly badPictures: number;
	/** The glTF extensions it requires that the engine does not know. */
	readonly unknown: readonly string[];
};

/** A model on show. */
export type ModelView = {
	readonly facts: ModelFacts;
	/** Plays clip `clip` (its index) on from where it stood. */
	play(clip: number): void;
	pause(): void;
	/** The model as it was first framed. */
	reset(): void;
	/** Whether the pointer and the keys turn it, as at first; off, a wheel or a swipe over it scrolls the page. */
	hold(on: boolean): void;
	/** What it shows now, on a plain canvas that outlives the view. */
	still(): HTMLCanvasElement;
	/** Lets go of the graphics memory, the listeners and the canvas. */
	dispose(): void;
};

/**
 * Why no model shows: no WebGL, a file that can't be read (`detail`: what the loader says), one with nothing to draw,
 * or one whose shapes are all in other files (`missing`).
 */
export type ModelFailure =
	| { readonly kind: "noWebgl" }
	| { readonly kind: "broken"; readonly detail: string }
	| { readonly kind: "empty" }
	| { readonly kind: "elsewhere"; readonly missing: readonly string[] };

export type ModelSource = {
	readonly bytes: ArrayBuffer;
	readonly format: ModelFormat;
	readonly decoders: { readonly draco: Decoder; readonly basis: Decoder };
	readonly signal: AbortSignal;
};

export type ModelEngine = {
	/** Opens `source` on a canvas of its own in `host`; rejects only when `source.signal` aborts it. */
	open(
		host: HTMLElement,
		source: ModelSource,
	): Promise<{ kind: "opened"; view: ModelView } | { kind: "failed"; failure: ModelFailure }>;
};

/** The event the engine's script hands itself over with, on its own element. */
export const ENGINE_READY = "jl.model-viewer:engine";
