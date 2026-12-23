// The engine's script: hands `open` to the page's facet through the element that loaded it (`../engine.ts`).

import { WebGLRenderer } from "three";
import { ENGINE_READY, type ModelEngine, type ModelFormat } from "./contract.ts";
import { readModel } from "./read.ts";
import { release, viewModel } from "./view.ts";

/** The formats whose sizes are metres, or are made so by the loader. */
const METRES = new Set<ModelFormat>(["glb", "gltf", "usdz"]);

const engine: ModelEngine = {
	async open(host, source) {
		const { signal, format } = source;
		let renderer: WebGLRenderer;
		try {
			renderer = new WebGLRenderer({ antialias: true, alpha: true });
		} catch {
			return { kind: "failed", failure: { kind: "noWebgl" } };
		}
		const canvas = renderer.domElement;
		const close = () => {
			renderer.dispose();
			// A browser keeps few contexts, and one let go of only when it gets around to it.
			renderer.forceContextLoss();
			canvas.remove();
		};
		try {
			const model = await readModel(source, renderer);
			if (signal.aborted) {
				release(model.root);
				signal.throwIfAborted();
			}
			if (!model.shapes && model.missing.length > 0) {
				close();
				return { kind: "failed", failure: { kind: "elsewhere", missing: model.missing } };
			}
			const view = viewModel(host, renderer, model);
			if (view === undefined) {
				release(model.root);
				close();
				return { kind: "failed", failure: { kind: "empty" } };
			}
			canvas.tabIndex = 0;
			canvas.setAttribute("role", "img");
			host.append(canvas);
			return {
				kind: "opened",
				view: {
					...view,
					facts: { ...view.facts, metres: METRES.has(format) },
					dispose() {
						view.dispose();
						close();
					},
				},
			};
		} catch (error) {
			close();
			signal.throwIfAborted();
			return { kind: "failed", failure: { kind: "broken", detail: detailOf(error) } };
		}
	},
};

/** The loader's words without three.js's name for itself. */
function detailOf(error: unknown): string {
	const text = error instanceof Error ? error.message : String((error as { error?: unknown } | null)?.error ?? error);
	return text.replace(/^THREE\.\w+:\s*/, "");
}

document.currentScript?.dispatchEvent(new CustomEvent(ENGINE_READY, { detail: engine }));
