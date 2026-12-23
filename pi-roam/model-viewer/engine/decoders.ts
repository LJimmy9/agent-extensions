// The Draco and KTX2 loaders of three.js with their workers started from this plugin's own files. As they come, they
// make each worker from a blob URL, which the page's Content Security Policy refuses; and a worker that fails to start
// leaves the model loading for good, so here its error fails the load.

import type { WebGLRenderer } from "three";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import type { Decoder } from "./contract.ts";
import { dataBytes } from "./data-url.ts";

const WORKERS = 2;

async function wasmOf(decoder: Decoder): Promise<ArrayBuffer> {
	const response = await fetch(decoder.wasm);
	if (!response.ok) throw new Error(`a decoder did not load (${response.status})`);
	return await response.arrayBuffer();
}

/** What of the loader's own is replaced (three.js marks it private; its types leave it out). */
type DracoInside = {
	decoderPending: Promise<void> | null;
	decoderConfig: { wasmBinary?: ArrayBuffer };
	workerSourceURL: string;
	_getWorker(task: number, cost: number): Promise<Worker & { _callbacks: Record<number, Waiting> }>;
	_initDecoder(): Promise<void>;
};
type Waiting = { reject(error: Error): void };

export function dracoLoader(decoder: Decoder): DRACOLoader {
	const loader = new DRACOLoader();
	loader.setWorkerLimit(WORKERS);
	const inside = loader as unknown as DracoInside;
	inside._initDecoder = () => {
		inside.decoderPending ??= wasmOf(decoder).then((wasm) => {
			inside.decoderConfig.wasmBinary = wasm;
			inside.workerSourceURL = decoder.script;
		});
		return inside.decoderPending;
	};
	const getWorker = inside._getWorker.bind(loader);
	inside._getWorker = async (task, cost) => {
		const worker = await getWorker(task, cost);
		worker.onerror = (event) => {
			const error = new Error(`Draco decoder: ${event.message ?? "did not start"}`);
			for (const waiting of Object.values(worker._callbacks)) waiting.reject(error);
		};
		return worker;
	};
	return loader;
}

type Ktx2Inside = {
	transcoderPending: Promise<void> | null;
	workerConfig: object;
	workerPool: { setWorkerCreator(create: () => Worker): void };
	init(): Promise<void>;
	load(url: string, done: (texture: unknown) => void, progress: unknown, failed: (error: unknown) => void): void;
};

export function ktx2Loader(decoder: Decoder, renderer: WebGLRenderer): KTX2Loader {
	const loader = new KTX2Loader();
	loader.setWorkerLimit(WORKERS);
	loader.detectSupport(renderer);
	const inside = loader as unknown as Ktx2Inside;
	inside.init = () => {
		inside.transcoderPending ??= wasmOf(decoder).then((wasm) => {
			inside.workerPool.setWorkerCreator(() => {
				const worker = new Worker(decoder.script);
				const transcoderBinary = wasm.slice(0);
				// As the worker says a failed task itself.
				worker.onerror = (event) => {
					const error = `KTX2 decoder: ${event.message ?? "did not start"}`;
					worker.dispatchEvent(new MessageEvent("message", { data: { type: "error", error, data: {} } }));
				};
				worker.postMessage({ type: "init", config: inside.workerConfig, transcoderBinary }, [transcoderBinary]);
				return worker;
			});
		});
		return inside.transcoderPending;
	};
	// Only a `data:` address comes here: other files are taken out before (`gltf-parts.ts`).
	inside.load = (url, done, _progress, failed) => {
		try {
			loader.parse(dataBytes(url), done, failed);
		} catch (error) {
			failed(error);
		}
	};
	return loader;
}
